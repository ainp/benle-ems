import { NextRequest } from "next/server";
import { queryUsers, createUser, updateUser, deleteUser } from "@/services/settings.service";
import { HQ_SCOPE_ROLE_REQUIRED_ROLES } from "@/lib/hq-scope-roles";
import { success, paginated, error, forbidden } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { isSuperAdmin, hasPermission, getEffectiveRoles } from "@/lib/permissions";
import { scanUserActiveDependencies, formatDependencySummary } from "@/services/user-dependencies.service";
import { orgMembershipWhere } from "@/services/user-organization.service";

const CAMPUS_ADMIN_ALLOWED_ROLES = ["sales", "teacher", "receptionist"];

async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const simple = sp.get("simple") === "true";
    const campusId = sp.get("campusId") || undefined;

    if (simple) {
      const isSuper = isSuperAdmin(ctx.roles);
      const roleCode = sp.get("roleCode") || undefined;
      const organizationId = sp.get("organizationId") || undefined;
      const keyword = sp.get("keyword")?.trim() || undefined;
      // 成员管理模式（带 organizationId）：按被编辑主体过滤归属 + 关键词搜索，并返回
      // 登录名/手机号/校区等敏感字段。这些字段超出通用 simple 选择器（仅 id+nickname）的
      // 暴露面，必须 franchise:write 把关 —— 否则任意登录用户都能借 simple 收集全员
      // 登录名/手机号/校区分配（越权 PII 收集）。通用模式保持历史投影与上限不变。
      const memberMode = !!organizationId;
      // ⚠️ 必须经 getEffectiveRoles 投影 scopeRole（与 withAuth 权限校验一致）：franchise:write
      // 矩阵只显式列 super_admin，但 hq_admin 是 UserOrganization.scopeRole（非 RBAC role），
      // 靠投影命中。直接判 ctx.roles 会误挡「仅 hq_admin scopeRole、无 super_admin 角色」的总部运营总监。
      if (memberMode && !hasPermission(getEffectiveRoles(ctx.roles, ctx.scopeRoles), "franchise:write")) {
        return forbidden("无权限: franchise:write");
      }
      const where: Record<string, unknown> = { status: 1, deletedAt: null };
      // 通用模式：非超管限本人校区。成员管理模式不施加此过滤——operator 已过 franchise:write 闸门
      // （super_admin 或经投影的 hq_admin，对主体内成员是 org 级管辖），范围交由 orgMembershipWhere 控制；
      // 否则纯 hq_admin（无 super_admin 角色、无校区）的 isSuper=false 会被限到空校区集 → 看到空列表。
      const scopeToOwnCampuses = !memberMode && !isSuper;
      if (campusId) {
        // 显式 campusId 过滤。⚠️ 非超管通用模式必须把它夹在本人管辖校区内：否则任意登录用户
        // 都能用 ?simple=true&campusId=<任意校区> 覆盖本人校区限制，越权枚举他校区员工
        // （去掉 take 上限后更可无界枚举）。越权校区收窄到空集（in:[] 匹配 0 行）。
        where.userCampuses = scopeToOwnCampuses && !ctx.campusIds.includes(campusId)
          ? { some: { campusId: { in: [] } } }
          : { some: { campusId } };
      } else if (scopeToOwnCampuses) {
        where.userCampuses = { some: { campusId: { in: ctx.campusIds } } };
      }
      if (roleCode) where.userRoles = { some: { role: { code: roleCode } } };
      // 组织归属过滤与关键词都用 OR；同时存在时用 AND 合并避免互相覆盖
      const andClauses: Record<string, unknown>[] = [];
      if (memberMode) andClauses.push({ OR: orgMembershipWhere(organizationId!) });
      if (keyword) {
        andClauses.push({
          OR: [
            { nickname: { contains: keyword, mode: "insensitive" } },
            { username: { contains: keyword, mode: "insensitive" } },
            { mobile: { contains: keyword } },
          ],
        });
      }
      if (andClauses.length) where.AND = andClauses;
      const users = await prisma.user.findMany({
        where,
        // 通用模式仅暴露 id+nickname（与历史一致，不向普通登录用户泄露 PII）；
        // 成员管理模式才返回敏感字段
        select: memberMode
          ? {
              id: true, nickname: true, username: true, mobile: true,
              userCampuses: { select: { campus: { select: { id: true, name: true } } } },
            }
          : { id: true, nickname: true },
        orderBy: { nickname: "asc" },
        // 两种模式都不设条数上限，必须列全所有符合条件的员工：
        // - 成员管理模式：候选 = 本主体名下校区员工 ∪ 游离用户（HQ 直营约百余人，加盟商更少）；
        //   旧 take:100 会静默截断（HQ 134 人只露前 100，每个校区都缺几人），导致「成员看着不全」。
        // - 通用模式：仅返回 id+昵称（无 PII）、非超管已按本人校区收窄，在职用户总量可控；
        //   旧 take:200 同样会截断（如审批人下拉，活跃用户 200+ 时丢人）。
        // 规模始终受 where（status=1 + 校区/角色/归属过滤）约束，不会无界扫描。
      });
      return success(users);
    }

    if (!hasPermission(ctx.roles, "settings:read")) {
      return forbidden("无权限: settings:read");
    }

    const page = parseInt(sp.get("page") || "1", 10);
    const pageSize = parseInt(sp.get("pageSize") || "20", 10);
    const includeDeleted = sp.get("includeDeleted") === "true";
    const keyword = sp.get("keyword") || undefined;
    const roleCode = sp.get("roleCode") || undefined;
    // 两个独立维度：在职状态（employment）+ 账号状态（account）
    const EMPLOYMENT_FILTERS = ["onboard", "left", "all"] as const;
    const ACCOUNT_FILTERS = ["active", "disabled", "all"] as const;
    const employmentParam = sp.get("employment") || undefined;
    const accountParam = sp.get("account") || undefined;
    let employmentFilter = EMPLOYMENT_FILTERS.includes(employmentParam as typeof EMPLOYMENT_FILTERS[number])
      ? (employmentParam as typeof EMPLOYMENT_FILTERS[number])
      : undefined;
    let accountFilter = ACCOUNT_FILTERS.includes(accountParam as typeof ACCOUNT_FILTERS[number])
      ? (accountParam as typeof ACCOUNT_FILTERS[number])
      : undefined;
    // 向后兼容旧单维度 status= 参数（旧前端/脚本/收藏 URL），映射到新双维度
    if (!employmentFilter && !accountFilter) {
      switch (sp.get("status")) {
        case "onboard":  employmentFilter = "onboard"; break;
        case "active":   employmentFilter = "onboard"; accountFilter = "active"; break;
        case "disabled": employmentFilter = "onboard"; accountFilter = "disabled"; break;
        case "left":     employmentFilter = "left"; break;
        case "all":      employmentFilter = "all"; break;
      }
    }

    const scopedCampusIds = isSuperAdmin(ctx.roles) ? undefined : ctx.campusIds;
    const result = await queryUsers({ campusId, campusIds: scopedCampusIds, page, pageSize, includeDeleted, keyword, roleCode, employmentFilter, accountFilter });
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

function validateCampusAdminRoles(roleIds: string[] | undefined, allowed: string[], allRoles: { id: string; code: string }[]): string | null {
  if (!roleIds || roleIds.length === 0) return null;
  for (const rid of roleIds) {
    const r = allRoles.find((x) => x.id === rid);
    if (!r || !allowed.includes(r.code)) return `无权分配角色: ${r?.code ?? rid}`;
  }
  return null;
}

async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    if (!body.nickname) return error("VALIDATION_ERROR", "请输入昵称");

    // campus_admin 只能创建允许的角色
    if (!isSuperAdmin(ctx.roles)) {
      const allRoles = await prisma.role.findMany({ select: { id: true, code: true } });
      const err = validateCampusAdminRoles(body.roleIds, CAMPUS_ADMIN_ALLOWED_ROLES, allRoles);
      if (err) return error("FORBIDDEN", err, 403);

      // campus_admin 创建的用户校区必须在自己管辖范围内
      const campusIds: string[] = body.campusIds || [];
      if (campusIds.some((cId: string) => !ctx.campusIds.includes(cId))) {
        return error("FORBIDDEN", "只能为自己管辖的校区创建用户", 403);
      }
    }

    // 隶属总部（hqScopeRole）是机构级提权，仅 super_admin 可设；并限定白名单值
    if (body.hqScopeRole) {
      if (!isSuperAdmin(ctx.roles)) {
        return error("FORBIDDEN", "仅超级管理员可设置「隶属总部」", 403);
      }
      if (!Object.keys(HQ_SCOPE_ROLE_REQUIRED_ROLES).includes(body.hqScopeRole)) {
        return error("VALIDATION_ERROR", "隶属总部角色非法");
      }
    }

    const user = await createUser(body);
    return success(user);
  } catch (e) {
    if (e && typeof e === "object" && "code" in e && e.code === "P2002") {
      return error("VALIDATION_ERROR", "登录名或手机号已被占用，请换一个");
    }
    const message = e instanceof Error ? e.message : "创建失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

async function handlePut(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    if (!body.id) return error("VALIDATION_ERROR", "缺少用户 ID");
    const { id, ...data } = body;

    // admin 账号保护：登录名不可修改
    if (data.username) {
      const targetUser = await prisma.user.findUnique({ where: { id }, select: { username: true } });
      if (targetUser?.username === "admin" && data.username !== "admin") {
        return error("FORBIDDEN", "admin 账号登录名不可修改", 403);
      }
    }

    // campus_admin 权限校验
    if (!isSuperAdmin(ctx.roles)) {
      // 检查目标用户是否在管辖范围内
      const targetUser = await prisma.user.findUnique({
        where: { id },
        include: {
          userCampuses: { select: { campusId: true } },
          userRoles: { include: { role: { select: { code: true } } } },
        },
      });
      if (!targetUser) return error("NOT_FOUND", "用户不存在", 404);

      // 目标用户现有角色必须在允许范围内
      const targetRoleCodes = targetUser.userRoles.map((ur) => ur.role.code);
      const hasRestrictedRole = targetRoleCodes.some(
        (code) => !CAMPUS_ADMIN_ALLOWED_ROLES.includes(code)
      );
      if (hasRestrictedRole) {
        return error("FORBIDDEN", "无权编辑该用户", 403);
      }

      // 新分配的角色也必须在允许范围内
      const allRoles = await prisma.role.findMany({ select: { id: true, code: true } });
      const err = validateCampusAdminRoles(data.roleIds, CAMPUS_ADMIN_ALLOWED_ROLES, allRoles);
      if (err) return error("FORBIDDEN", err, 403);
    }

    // 隶属总部（hqScopeRole）是机构级提权，仅 super_admin 可设/收回（镜像 POST 守卫）。
    // null = 显式收回，同样受 super_admin 限定；非 null 时校验白名单值。service 层再兜底主角色匹配。
    if ("hqScopeRole" in data) {
      if (!isSuperAdmin(ctx.roles)) {
        return error("FORBIDDEN", "仅超级管理员可变更「隶属总部」", 403);
      }
      if (data.hqScopeRole !== null && !Object.keys(HQ_SCOPE_ROLE_REQUIRED_ROLES).includes(data.hqScopeRole)) {
        return error("VALIDATION_ERROR", "隶属总部角色非法");
      }
    }

    const user = await updateUser(id, data, ctx.userId);
    return success(user);
  } catch (e) {
    if (e && typeof e === "object" && "code" in e && e.code === "P2002") {
      return error("VALIDATION_ERROR", "登录名或手机号已被占用，请换一个");
    }
    const message = e instanceof Error ? e.message : "更新失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

async function handleDelete(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const id = sp.get("id");
    if (!id) return error("VALIDATION_ERROR", "缺少用户 ID");

    // 不能删除自己
    if (id === ctx.userId) {
      return error("FORBIDDEN", "不能删除自己的账号", 403);
    }

    const isSuper = isSuperAdmin(ctx.roles);
    const isCampusAdmin = ctx.roles.includes("campus_admin");

    if (!isSuper && !isCampusAdmin) {
      return error("FORBIDDEN", "无删除权限", 403);
    }

    // campus_admin 权限校验
    if (!isSuper) {
      const targetUser = await prisma.user.findUnique({
        where: { id },
        include: {
          userCampuses: { select: { campusId: true } },
          userRoles: { include: { role: { select: { code: true } } } },
        },
      });
      if (!targetUser) return error("NOT_FOUND", "用户不存在", 404);

      // 目标用户角色必须在允许范围内（不能删除 super_admin / campus_admin / finance）
      const targetRoleCodes = targetUser.userRoles.map((ur) => ur.role.code);
      const hasRestrictedRole = targetRoleCodes.some(
        (code) => !CAMPUS_ADMIN_ALLOWED_ROLES.includes(code)
      );
      if (hasRestrictedRole) {
        return error("FORBIDDEN", "无权删除该用户", 403);
      }

      // 目标用户校区必须在管辖范围内
      const targetCampusIds = targetUser.userCampuses.map((uc) => uc.campusId);
      const hasAccess = targetCampusIds.length > 0 &&
        targetCampusIds.every((cId) => ctx.campusIds.includes(cId));
      if (!hasAccess) {
        return error("FORBIDDEN", "只能删除自己管辖校区的用户", 403);
      }
    }

    // 删除前依赖检查：有任何未完成业务关联，禁止删除，引导走转岗流程
    const deps = await scanUserActiveDependencies(id);
    if (deps.total > 0) {
      return error(
        "USER_HAS_DEPENDENCIES",
        `该用户名下还有 ${formatDependencySummary(deps)}，请先通过"转岗"将业务转移给其他人后再停用`,
        422,
      );
    }

    await deleteUser(id);
    return success({ id });
  } catch (e) {
    // Prisma 外键约束错误 P2003：兜底（理论上依赖检查已覆盖，仅历史/未盘点字段触发）
    if (e && typeof e === "object" && "code" in e && e.code === "P2003") {
      return error("VALIDATION_ERROR", "该用户存在系统未识别的业务关联，请联系管理员排查");
    }
    const message = e instanceof Error ? e.message : "删除失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet); // simple 模式仅登录，完整模式内部检查 settings:read
export const POST = withAuth(handlePost, { permission: "settings:write" });
export const PUT = withAuth(handlePut, { permission: "settings:write" });
export const DELETE = withAuth(handleDelete, { permission: "settings:write" });
