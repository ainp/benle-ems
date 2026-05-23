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

import { Prisma } from "@prisma/client";
import type { AuthContext } from "./with-auth";
import { prisma } from "./prisma";

/** 紧凑的 scope 输入（避免到处传整个 AuthContext） */
export type OrgScopeInput = Pick<AuthContext, "orgIds" | "orgScopeAll">;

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

/**
 * Raw SQL 场景下构造 organizationId IN (...) 片段。
 *
 * 调用方明确传"列名表达式"的 SQL 片段（必须 hardcoded，不能拼用户输入），
 * helper 决定要不要拼接 + fail-closed 兜底。
 *
 * @param scope 紧凑 scope 输入（orgIds + orgScopeAll）
 * @param buildIn 接受 orgIds 返回完整 SQL 片段（含 AND/列名）的回调
 * @returns Prisma.Sql 片段；orgScopeAll=true 时返回 Prisma.empty
 *
 * @example
 *   const orgClause = buildOrgScopeClause(
 *     { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll },
 *     ids => Prisma.sql`AND c."organizationId" IN (${Prisma.join(ids)})`
 *   );
 *   await prisma.$queryRaw`SELECT ... FROM campuses c WHERE c.id IS NOT NULL ${orgClause}`;
 *
 * Why fail-closed：orgScopeAll=false 但 orgIds=[] 时拼入 ["__NO_ORG__"]，让查询自然返回 0 行；
 *   绝不输出 Prisma.empty（那等价于"看全部"，与意图相反）
 */
export function buildOrgScopeClause(
  scope: OrgScopeInput,
  buildIn: (orgIds: string[]) => Prisma.Sql,
): Prisma.Sql {
  if (scope.orgScopeAll) return Prisma.empty;
  const orgIds = scope.orgIds && scope.orgIds.length > 0 ? scope.orgIds : ["__NO_ORG__"];
  return buildIn(orgIds);
}

/**
 * 写入入口防御：校验 input.campusId 是否属于 ctx 可见 organization 范围。
 *
 * 用于 createLead / createStudent / createVisit / createFollowUp 等接受外部 campusId
 * 的 POST 端点。即便 Extension 会按 campus.organizationId 自动派生写入侧 organizationId，
 * 攻击者只要知道一个其他 org 的 campusId 仍可成功注入跨 org 数据，必须在入口拦截。
 *
 * 行为：
 *   - orgScopeAll=true → 直通
 *   - campus 不存在 → throw "校区不存在"
 *   - campus.organizationId 不在 orgIds → throw "无权操作该校区"
 *
 * @throws Error 校验失败时抛 Error（API 层捕获后返回 403/400）
 */
export async function assertCampusOrgAccess(
  scope: OrgScopeInput,
  campusId: string,
): Promise<void> {
  if (scope.orgScopeAll) return;
  const campus = await prisma.campus.findUnique({
    where: { id: campusId },
    select: { organizationId: true },
  });
  if (!campus) throw new Error("校区不存在");
  if (!campus.organizationId || !(scope.orgIds ?? []).includes(campus.organizationId)) {
    throw new Error("无权操作该校区");
  }
}
