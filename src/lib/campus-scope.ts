/**
 * Campus 数据范围解析（多校区 finance / campus_admin 适配）
 *
 * 历史问题：所有 campus-scoped API 都用 `ctx.campusIds[0]` 强制单校区，导致
 * 多校区财务/校管被坑（看不到自己管理的其他校区数据）。
 *
 * 新规则：
 * - super_admin（scope=all）：跟前端走（可空）
 * - campus 角色（campus_admin / finance / receptionist / sales）：
 *   1. 前端传了 campusId 且在 ctx.campusIds 里 → 用前端选的（多校区切换）
 *   2. 前端传了但越权（不在 ctx.campusIds 里）→ throw FORBIDDEN
 *   3. 前端没传 → fallback ctx.campusIds[0]（兼容旧调用方 / 默认行为）
 * - teacher：路径不走 campusId（按 attendance/schedule.classId → class_teachers.userId 过滤），
 *   调用方应直接处理 teacher 分支
 */

import type { AuthContext } from "./with-auth";

export class CampusForbiddenError extends Error {
  readonly code = "CAMPUS_FORBIDDEN" as const;
  constructor(message = "无权访问该校区数据") {
    super(message);
    this.name = "CampusForbiddenError";
  }
}

/**
 * 列表 API 解析有效 campusId（用于 WHERE 条件）
 *
 * @throws CampusForbiddenError 前端传了越权的 campusId
 */
export function resolveCampusFilter(
  ctx: AuthContext,
  requestedCampusId: string | null | undefined,
): string | undefined {
  if (ctx.isSuperAdmin) {
    return requestedCampusId || undefined;
  }
  if (ctx.campusIds.length === 0) {
    throw new CampusForbiddenError("用户未绑定任何校区");
  }
  if (requestedCampusId) {
    if (!ctx.campusIds.includes(requestedCampusId)) {
      throw new CampusForbiddenError();
    }
    return requestedCampusId;
  }
  return ctx.campusIds[0];
}

/**
 * 详情 / 操作 API 行级权限校验（实体已查出，要看 ctx 是否有权访问其 campus）
 */
export function canAccessCampus(ctx: AuthContext, entityCampusId: string | null | undefined): boolean {
  if (ctx.isSuperAdmin) return true;
  if (!entityCampusId) return false;
  return ctx.campusIds.includes(entityCampusId);
}

/**
 * 搜索 / 聚合 API 多校区并集解析（与 resolveCampusFilter 单值版互补）
 *
 * - super_admin：requested 存在 → [requested]；否则 → []（不过滤）
 * - 非 super_admin + campusIds 空 → throw（防误展示）
 * - 非 super_admin + 传 requested 越权 → throw
 * - 非 super_admin + 传 requested 命中 → [requested]（切到单校区视图）
 * - 非 super_admin + 没传 → ctx.campusIds（全部并集）
 *
 * @returns 空数组 = 不加 campus filter；非空 = filter `campusId IN [...]`
 */
export function resolveCampusFilterMulti(
  ctx: AuthContext,
  requestedCampusId: string | null | undefined,
): string[] {
  if (ctx.isSuperAdmin) {
    return requestedCampusId ? [requestedCampusId] : [];
  }
  if (ctx.campusIds.length === 0) {
    throw new CampusForbiddenError("用户未绑定任何校区");
  }
  if (requestedCampusId) {
    if (!ctx.campusIds.includes(requestedCampusId)) {
      throw new CampusForbiddenError();
    }
    return [requestedCampusId];
  }
  return ctx.campusIds;
}
