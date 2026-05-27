import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
import { hash } from "bcryptjs";
import { upsertUserDoc, deleteUserDoc, fireSearchSync } from "./search.service";

// ========== 用户管理 ==========

export async function queryUsers(params: { campusId?: string; campusIds?: string[]; page: number; pageSize: number; includeDeleted?: boolean }) {
  const { campusId, campusIds, page, pageSize, includeDeleted } = params;
  const where: Record<string, unknown> = {};
  if (!includeDeleted) where.deletedAt = null;
  if (campusId) where.campusId = campusId;
  // 校区范围过滤（campus_admin 只看管辖校区的用户）
  if (campusIds) {
    where.userCampuses = { some: { campusId: { in: campusIds } } };
  }
  const skip = (page - 1) * pageSize;

  const [data, total] = await Promise.all([
    prisma.user.findMany({
      where,
      include: {
        campus: { select: { id: true, name: true } },
        userRoles: { include: { role: { select: { id: true, name: true, code: true } } } },
        userCampuses: { include: { campus: { select: { id: true, name: true } } } },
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
}) {
  const { roleIds, campusId, campusIds, password, ...userData } = data;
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
}, operatorId?: string) {
  const { roleIds, campusId, campusIds, password, username, ...userData } = data;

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
