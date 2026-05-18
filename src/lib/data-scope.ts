/**
 * 数据范围判定
 *
 * 根据用户角色决定数据可见范围：
 * - all: 超级管理员，无任何过滤
 * - campus: 校区级（campus_admin / finance / receptionist），按 campusId 过滤
 * - sales: 销售人员，只看自己名下数据
 * - teacher: 教师，只看自己任教的班级/排课
 *
 * 后端 AuthContext 与前端 useAuth 共用此函数，保证 RBAC 单一真源（避免角色优先级前后端漂移）。
 */

import type { RoleCode } from "./permissions";

export type DataScope = "all" | "campus" | "sales" | "teacher";

export interface DataScopeInput {
  isSuperAdmin: boolean;
  roles: readonly RoleCode[];
}

export function getDataScope(input: DataScopeInput): DataScope {
  if (input.isSuperAdmin) return "all";
  if (input.roles.includes("sales")) return "sales";
  if (input.roles.includes("teacher")) return "teacher";
  // campus_admin / finance / receptionist → 校区级
  return "campus";
}

/**
 * 教师视角行级过滤 helper。
 *
 * 收敛教师报表 API 重复模板：
 *   const scope = getDataScope({...});
 *   const teacherUserId = scope === "teacher" ? ctx.userId : sp.get("teacherUserId") || undefined;
 *
 * teacher 角色强制锁到自己 userId（不接受 query 覆盖，防越权）；
 * 其他角色可由 query 覆盖（管理员查指定教师）。
 */
export function resolveTeacherFilter(
  ctx: { isSuperAdmin: boolean; roles: readonly RoleCode[]; userId: string },
  requestedTeacherUserId: string | null | undefined,
): string | undefined {
  const scope = getDataScope({ isSuperAdmin: ctx.isSuperAdmin, roles: ctx.roles });
  if (scope === "teacher") return ctx.userId;
  return requestedTeacherUserId || undefined;
}
