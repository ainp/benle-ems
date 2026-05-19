/**
 * 首页角色推断（前后端共用）。
 *
 * 多角色用户按管理层 > 执行层优先级取首角色；未识别角色兜底到 reception（最简视图）。
 */

import type { RoleCode } from "./permissions";

export type HomeRole = "admin" | "campus" | "finance" | "sales" | "teacher" | "reception";

export const HOME_ROLES: readonly HomeRole[] = ["admin", "campus", "finance", "sales", "teacher", "reception"];

export interface HomeRoleInput {
  isSuperAdmin: boolean;
  roles: readonly RoleCode[];
}

export function inferHomeRole(input: HomeRoleInput): HomeRole {
  if (input.isSuperAdmin) return "admin";
  const roles = input.roles;
  if (roles.includes("campus_admin")) return "campus";
  if (roles.includes("finance")) return "finance";
  if (roles.includes("sales")) return "sales";
  if (roles.includes("teacher")) return "teacher";
  if (roles.includes("receptionist")) return "reception";
  return "reception";
}

export function isHomeRole(value: string | null | undefined): value is HomeRole {
  return value !== null && value !== undefined && (HOME_ROLES as readonly string[]).includes(value);
}
