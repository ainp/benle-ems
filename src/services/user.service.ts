import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
import { hash } from "bcryptjs";
import { upsertUserDoc, deleteUserDoc, fireSearchSync } from "./search.service";
import { HQ_SCOPE_ROLE_REQUIRED_ROLES } from "@/lib/hq-scope-roles";

// ========== 用户管理 ==========

/**
 * 用户状态是两个彼此独立的维度，不可混为一谈：
 *  - 在职状态（deletedAt）：onboard=在职(默认) / left=离职(软删) / all=全部
 *  - 账号状态（status）：    active=启用 / disabled=停用 / all=全部(默认)
 */
export type EmploymentFilter = "onboard" | "left" | "all";
export type AccountFilter = "active" | "disabled" | "all";

export async function queryUsers(params: {
  campusId?: string;
  campusIds?: string[];
  page: number;
  pageSize: number;
  includeDeleted?: boolean;
  keyword?: string;
  roleCode?: string;
  employmentFilter?: EmploymentFilter;
  accountFilter?: AccountFilter;
}) {
  const { campusId, campusIds, page, pageSize, includeDeleted, keyword, roleCode, employmentFilter, accountFilter } = params;
  const where: Record<string, unknown> = {};

  // 维度一：在职状态（deletedAt）。默认仅看在职；未显式指定时兼容旧 includeDeleted 语义。
  switch (employmentFilter) {
    case "left": where.deletedAt = { not: null }; break;
    case "all":  break; // 不限
    case "onboard": where.deletedAt = null; break;
    default: if (!includeDeleted) where.deletedAt = null; break;
  }
  // 维度二：账号状态（status）。默认不限（启用+停用都看）。
  switch (accountFilter) {
    case "active":   where.status = 1; break;
    case "disabled": where.status = 0; break;
    case "all":
    default: break; // 不限
  }

  // 校区 scope（campus_admin）与校区筛选都作用于 userCampuses，用 AND 数组求交避免同 key 覆盖
  const and: Record<string, unknown>[] = [];
  // 校区范围过滤（campus_admin 只看管辖校区的用户）
  if (campusIds) and.push({ userCampuses: { some: { campusId: { in: campusIds } } } });
  // 校区筛选（前端「管理校区」下拉，按 userCampuses 多对多匹配）
  if (campusId) and.push({ userCampuses: { some: { campusId } } });

  // 关键词：昵称 / 登录名 / 手机号 / 邮箱 模糊匹配（英文大小写不敏感）
  const kw = keyword?.trim();
  if (kw) {
    and.push({
      OR: [
        { nickname: { contains: kw, mode: "insensitive" } },
        { username: { contains: kw, mode: "insensitive" } },
        { mobile: { contains: kw } },
        { email: { contains: kw, mode: "insensitive" } },
      ],
    });
  }

  // 角色筛选
  if (roleCode) and.push({ userRoles: { some: { role: { code: roleCode } } } });

  if (and.length > 0) where.AND = and;

  const skip = (page - 1) * pageSize;

  const [data, total] = await Promise.all([
    prisma.user.findMany({
      where,
      include: {
        campus: { select: { id: true, name: true } },
        userRoles: { include: { role: { select: { id: true, name: true, code: true } } } },
        userCampuses: { include: { campus: { select: { id: true, name: true } } } },
        userOrganizations: { select: { scopeRole: true, organization: { select: { code: true, name: true, shortName: true } } } },
        successor: { select: { id: true, nickname: true } },
      },
      orderBy: { createdAt: "desc" },
      skip,
      take: pageSize,
    }),
    prisma.user.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

export async function createUser(data: {
  nickname: string;
  username?: string;
  password?: string;
  mobile?: string;
  email?: string;
  campusId?: string;
  roleIds?: string[];
  campusIds?: string[];
  /** 隶属总部：传则挂 UserOrganization{HQ, hqScopeRole}（hq_admin / hq_finance）。上层须守卫仅 super_admin 可设。 */
  hqScopeRole?: string;
}) {
  const { roleIds, campusId, campusIds, password, hqScopeRole, ...userData } = data;
  // 自动生成用户名（如果未提供）
  const username = userData.username || `user_${Date.now()}`;
  // 密码：必须提供，不允许默认弱密码
  if (!password || password.trim().length < 6) {
    throw new Error("初始密码不能为空，且长度至少 6 位");
  }
  // 角色和校区：必填（super_admin 自动跨所有校区，可不传 campusIds）
  if (!roleIds || roleIds.length === 0) {
    throw new Error("请至少选择一个角色");
  }
  const roleRows = await prisma.role.findMany({
    where: { id: { in: roleIds } },
    select: { code: true },
  });
  const isSuperAdminRole = roleRows.some((r) => r.code === "super_admin");
  if (!isSuperAdminRole && (!campusIds || campusIds.length === 0)) {
    throw new Error("请至少选择一个管理校区");
  }
  // 隶属总部守卫（service 层兜底所有调用方，防绕过 API / 未白名单值）：
  // ① hqScopeRole 必须在白名单内（防写入任意/未授权 scopeRole 直接挂 UserOrganization）；
  // ② 且必须与被创建用户【主角色】匹配，否则造出「非超管主角色 + hq_admin 经 getEffectiveRoles
  //    投影成 super_admin 权限 + orgScopeAll 看全公司」的错位提权账号（lessons #304）。
  if (hqScopeRole) {
    const required = HQ_SCOPE_ROLE_REQUIRED_ROLES[hqScopeRole];
    if (!required) throw new Error(`「隶属总部」角色非法：${hqScopeRole}`);
    const codes = new Set(roleRows.map((r) => r.code));
    if (!required.some((rc) => codes.has(rc))) {
      throw new Error(`「隶属总部·${hqScopeRole}」仅可配角色：${required.join(" / ")}`);
    }
  }
  const passwordHash = await hash(password, 12);

  const user = await runScopedTx(async (tx) => {
    const created = await tx.user.create({
      data: {
        ...userData,
        username,
        passwordHash,
        status: 1,
        mustChangePassword: true,
        ...(campusId ? { campus: { connect: { id: campusId } } } : {}),
      },
    });
    // 写入角色关联
    if (roleIds && roleIds.length > 0) {
      await tx.userRole.createMany({
        data: roleIds.map((roleId) => ({ userId: created.id, roleId })),
      });
    }
    // 写入多校区关联
    if (campusIds && campusIds.length > 0) {
      await tx.userCampus.createMany({
        data: campusIds.map((cId) => ({ userId: created.id, campusId: cId })),
      });
    }
    // 隶属总部：挂 UserOrganization{HQ, hqScopeRole}（与迁移脚本 02h_hq_staff 同一归属模型）
    if (hqScopeRole) {
      const hqOrg = await tx.organization.findUnique({ where: { code: "HQ" }, select: { id: true } });
      if (!hqOrg) throw new Error("未找到总部(HQ)机构，无法设置「隶属总部」");
      await tx.userOrganization.upsert({
        where: { userId_organizationId: { userId: created.id, organizationId: hqOrg.id } },
        update: { scopeRole: hqScopeRole },
        create: { userId: created.id, organizationId: hqOrg.id, scopeRole: hqScopeRole },
      });
    }
    return created;
  });

  fireSearchSync(`upsertUserDoc(create)`, upsertUserDoc(user.id));
  return user;
}

export async function updateUser(id: string, data: {
  nickname?: string;
  username?: string;
  mobile?: string;
  email?: string;
  campusId?: string;
  status?: number;
  roleIds?: string[];
  campusIds?: string[];
  password?: string;
  /**
   * 隶属总部显式同步（来自系统设置「编辑用户·隶属总部」勾选；该勾选框语义 = hq_admin 总部超级管理员）：
   *   undefined = 不触碰 HQ 归属（保持旧行为，仅角色降级时由下方一致性逻辑自动收回）；
   *   字符串    = 校验白名单 + 主角色匹配后 upsert UserOrganization{HQ, hqScopeRole}；
   *   null      = 仅收回 hq_admin（取消勾选语义）。**不动 hq_finance / hq_bd**——它们由
   *               「组织成员管理」页治理，否则一次无关的用户编辑保存会误删总部财务/BD 身份。
   * 上层须守卫仅 super_admin 可设（与 createUser 守卫对称）。
   */
  hqScopeRole?: string | null;
}, operatorId?: string) {
  const { roleIds, campusId, campusIds, password, username, hqScopeRole, ...userData } = data;

  const user = await runScopedTx(async (tx) => {
    const updateData: Record<string, unknown> = { ...userData };
    let credentialChanged = false;

    // 检测登录名变更
    if (username !== undefined) {
      const current = await tx.user.findUnique({ where: { id }, select: { username: true } });
      if (current && current.username !== username) {
        updateData.username = username;
        credentialChanged = true;
      }
    }

    // 检测密码变更
    if (password) {
      updateData.passwordHash = await hash(password, 12);
      credentialChanged = true;
    }

    // 角色 / 校区变更也需要刷新 JWT（否则前端 session 中的 campusIds/roles 是旧的，校区切换器/权限校验都会出错）
    if (roleIds !== undefined || campusIds !== undefined) {
      credentialChanged = true;
    }

    // 凭证变更时自增版本号，强制重新登录
    if (credentialChanged) {
      updateData.credentialVersion = { increment: 1 };
      // 他人重置密码（非 admin 账号）→ 强制首次登录改密
      if (password && operatorId && operatorId !== id) {
        const target = await tx.user.findUnique({ where: { id }, select: { username: true } });
        if (target?.username !== "admin") {
          updateData.mustChangePassword = true;
        }
      }
    }

    if (campusId !== undefined) {
      updateData.campus = { connect: { id: campusId } };
    }

    const user = await tx.user.update({
      where: { id },
      data: updateData,
    });

    // 更新角色关联（先删后建）
    if (roleIds !== undefined) {
      await tx.userRole.deleteMany({ where: { userId: id } });
      if (roleIds.length > 0) {
        await tx.userRole.createMany({
          data: roleIds.map((roleId) => ({ userId: id, roleId })),
        });
      }
      // 隶属总部一致性：角色降级后若不再匹配现有总部归属，收回 UserOrganization{HQ, hq_admin/hq_finance}，
      // 防「主角色降级但 hq_admin 残留 → getEffectiveRoles 投影越权看全公司」错位账号（lessons #304；与 createUser 守卫对称）。
      const newCodes = new Set(
        roleIds.length
          ? (await tx.role.findMany({ where: { id: { in: roleIds } }, select: { code: true } })).map((r) => r.code)
          : [],
      );
      const hqOrgs = await tx.userOrganization.findMany({
        where: { userId: id, organization: { code: "HQ" } },
        select: { id: true, scopeRole: true },
      });
      for (const uo of hqOrgs) {
        // 仅约束受治理的 HQ 提权身份（hq_admin/hq_finance）；hq_bd / franchisee_* 与主角色正交，不收回
        const required = HQ_SCOPE_ROLE_REQUIRED_ROLES[uo.scopeRole];
        if (!required) continue;
        if (!required.some((rc) => newCodes.has(rc))) {
          await tx.userOrganization.delete({ where: { id: uo.id } });
        }
      }
    }

    // 更新校区关联（先删后建）
    if (campusIds !== undefined) {
      await tx.userCampus.deleteMany({ where: { userId: id } });
      if (campusIds.length > 0) {
        await tx.userCampus.createMany({
          data: campusIds.map((cId) => ({ userId: id, campusId: cId })),
        });
      }
    }

    // 隶属总部显式同步（与 createUser 守卫对称；必须排在角色更新之后，让显式意图覆盖上方的自动收回）：
    //   - 字符串：校验白名单 + 主角色匹配 → upsert UserOrganization{HQ, scopeRole}；
    //   - null：仅收回 hq_admin（取消勾选语义）。
    // undefined 时不进入本块，保持「仅角色降级自动收回」的旧行为不变。
    if (hqScopeRole !== undefined) {
      const hqOrg = await tx.organization.findUnique({ where: { code: "HQ" }, select: { id: true } });
      if (!hqOrg) throw new Error("未找到总部(HQ)机构，无法变更「隶属总部」");
      if (hqScopeRole === null) {
        // 只删 hq_admin（勾选框只治理它）；hq_finance / hq_bd 由「组织成员管理」页治理，不能在此误删。
        await tx.userOrganization.deleteMany({
          where: { userId: id, organizationId: hqOrg.id, scopeRole: "hq_admin" },
        });
      } else {
        const required = HQ_SCOPE_ROLE_REQUIRED_ROLES[hqScopeRole];
        if (!required) throw new Error(`「隶属总部」角色非法：${hqScopeRole}`);
        // 用更新后的最新主角色校验匹配：roleIds 可能未随本次提交变更，故直接查 DB 取真值，
        // 防「主角色低于该档 + hq_admin 经 getEffectiveRoles 投影越权看全公司」的错位提权（lessons #304）。
        const codes = new Set(
          (await tx.userRole.findMany({ where: { userId: id }, include: { role: { select: { code: true } } } }))
            .map((ur) => ur.role.code),
        );
        if (!required.some((rc) => codes.has(rc))) {
          throw new Error(`「隶属总部·${hqScopeRole}」仅可配角色：${required.join(" / ")}`);
        }
        await tx.userOrganization.upsert({
          where: { userId_organizationId: { userId: id, organizationId: hqOrg.id } },
          update: { scopeRole: hqScopeRole },
          create: { userId: id, organizationId: hqOrg.id, scopeRole: hqScopeRole },
        });
      }
    }

    return user;
  });

  fireSearchSync(`upsertUserDoc(update)`, upsertUserDoc(id));
  return user;
}

/** 硬删除用户（有业务数据关联时拒绝删除） */
export async function deleteUser(id: string) {
  const deleted = await runScopedTx(async (tx) => {
    // 先删除角色和校区关联（Cascade 关系）
    await tx.userRole.deleteMany({ where: { userId: id } });
    await tx.userCampus.deleteMany({ where: { userId: id } });
    // 硬删除用户——如果有订单/作业等外键引用，Prisma 会抛出外键约束错误
    return tx.user.delete({ where: { id } });
  });
  fireSearchSync(`deleteUserDoc(${id})`, deleteUserDoc(id));
  return deleted;
}

// ========== 角色管理 ==========

export async function queryRoles() {
  return prisma.role.findMany({
    orderBy: { sort: "asc" },
  });
}

/** 仅允许更新 name（display name）；code/sort/status 等不可改 */
export async function updateRoleName(id: string, name: string) {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("角色名称不能为空");
  if (trimmed.length > 50) throw new Error("角色名称不能超过 50 字符");
  return prisma.role.update({
    where: { id },
    data: { name: trimmed },
  });
}
