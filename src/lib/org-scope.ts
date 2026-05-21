/**
 * Organization scope helper（M2.2 加盟模式应用层）
 *
 * 设计目标：与 PG RLS（M1.3 已上线）双保险——
 *   - DB 层：RLS policy 强制隔离（最后兜底）
 *   - service 层：显式 withOrgScope 让 EXPLAIN 走 organizationId 索引，性能与可读性双赢
 *
 * 三个 helper：
 *   - getOrgScope(ctx): 推导出查询 scope（"all" 或 orgIds[]）
 *   - withOrgScope(where, ctx): 给 Prisma where 追加 organizationId 过滤（orgScopeAll 时直通）
 *   - assertOrgAccess(ctx, organizationId): 单条记录访问校验（用于 update/delete 等单行写）
 *
 * 行为约定：
 *   - orgScopeAll=true → where 不变（看全部）
 *   - orgScopeAll=false 且 orgIds 非空 → 加 organizationId: { in: orgIds }
 *   - orgScopeAll=false 且 orgIds 为空 → 加 organizationId: { in: ["__NO_ORG__"] }
 *     即必返回 0 行（防止"空数组当 IN 子句"被某些 ORM 错误降级为 TRUE）
 */

import type { AuthContext } from "./with-auth";

export interface OrgScope {
  /** true=可见全部 Organization */
  all: boolean;
  /** all=false 时受限的 organization id 集合 */
  orgIds: string[];
}

export function getOrgScope(ctx: Pick<AuthContext, "orgIds" | "orgScopeAll">): OrgScope {
  if (ctx.orgScopeAll) return { all: true, orgIds: [] };
  return { all: false, orgIds: ctx.orgIds ?? [] };
}

/**
 * 给 Prisma where 追加 organizationId 过滤。
 *
 * @param where 现有 where 对象
 * @param ctx AuthContext（取 orgIds + orgScopeAll）
 * @returns 新的 where 对象（不可变操作）
 *
 * @example
 *   const where = withOrgScope({ deletedAt: null }, ctx);
 *   // 受限用户：{ deletedAt: null, organizationId: { in: [...] } }
 *   // hq_* / super_admin：{ deletedAt: null }
 */
export function withOrgScope<T extends Record<string, unknown>>(
  where: T,
  ctx: Pick<AuthContext, "orgIds" | "orgScopeAll">,
): T & { organizationId?: { in: string[] } } {
  const scope = getOrgScope(ctx);
  if (scope.all) return where as T & { organizationId?: { in: string[] } };
  const orgIds = scope.orgIds.length > 0 ? scope.orgIds : ["__NO_ORG__"];
  return { ...where, organizationId: { in: orgIds } };
}

/**
 * 校验单条记录的 organizationId 是否在用户可见范围内。
 *
 * 用于 update/delete 前的单行校验（先 findUnique 拿 organizationId 再 assert）。
 */
export function assertOrgAccess(
  ctx: Pick<AuthContext, "orgIds" | "orgScopeAll">,
  organizationId: string | null | undefined,
): boolean {
  if (ctx.orgScopeAll) return true;
  if (!organizationId) return false;
  return (ctx.orgIds ?? []).includes(organizationId);
}
