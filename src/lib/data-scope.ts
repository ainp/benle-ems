/**
 * 数据范围判定
 *
 * 根据用户角色决定数据可见范围：
 * - all: 超级管理员，无任何过滤
 * - campus: 校区级（campus_admin / finance / receptionist），按 campusId 过滤
 * - sales: 销售人员，只看自己名下数据
 * - teacher: 教师，只看自己任教的班级/排课
 */

import type { AuthContext } from "./with-auth";

export type DataScope = "all" | "campus" | "sales" | "teacher";

/** 根据认证上下文判定数据范围 */
export function getDataScope(ctx: AuthContext): DataScope {
  if (ctx.isSuperAdmin) return "all";
  if (ctx.roles.includes("sales")) return "sales";
  if (ctx.roles.includes("teacher")) return "teacher";
  // campus_admin / finance / receptionist → 校区级
  return "campus";
}
