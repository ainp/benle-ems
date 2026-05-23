/**
 * Mini API 派生 OrgScopeInput
 *
 * 与 with-auth.ts admin AuthContext 不同，MiniAuthContext 不带 orgIds/orgScopeAll 字段（mini JWT
 * payload 历史已签发，扩字段对老 token 不兼容）。本 helper 在每次 mini 写入路径上现场查
 * UserOrganization 表派生 OrgScopeInput，供 assertCampusOrgAccess 等防御 helper 使用。
 *
 * 派生规则（与 with-auth.ts 一致）：
 *   - userType=parent → orgScopeAll=true（家长视角不受 org 边界，由 studentIds 兜底）
 *   - staff + super_admin → orgScopeAll=true
 *   - staff + 任意 scopeRole 以 hq_ 开头 → orgScopeAll=true（HQ 视角）
 *   - staff + 其它 → orgIds = UserOrganization.organizationId 集合
 *
 * 性能：每次调用 1 次 db query。Mini 写入流量小，可接受；批 5 改 token payload 携带后此 helper 可弃用。
 */

import { prisma } from "./prisma";
import type { MiniAuthContext } from "./mini-auth";
import type { OrgScopeInput } from "./org-scope";

export async function getMiniOrgScope(ctx: MiniAuthContext): Promise<OrgScopeInput> {
  if (ctx.userType !== "staff") return { orgIds: [], orgScopeAll: true };
  if (ctx.roles.includes("super_admin")) return { orgIds: [], orgScopeAll: true };
  const userOrgs = await prisma.userOrganization.findMany({
    where: { userId: ctx.userId },
    select: { organizationId: true, scopeRole: true },
  });
  const hasHq = userOrgs.some((u) => u.scopeRole?.startsWith("hq_"));
  if (hasHq) return { orgIds: [], orgScopeAll: true };
  return { orgIds: userOrgs.map((u) => u.organizationId), orgScopeAll: false };
}
