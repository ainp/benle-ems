/**
 * Mini API 派生 OrgScopeInput
 *
 * 与 with-auth.ts admin AuthContext 不同，MiniAuthContext 不带 orgIds/orgScopeAll 字段（mini JWT
 * payload 历史已签发，扩字段对老 token 不兼容）。本 helper 在每次 mini 写入路径上现场查派生
 * OrgScopeInput，供 assertCampusOrgAccess 等防御 helper 使用。
 *
 * 派生规则（严格对齐 src/lib/auth.ts 的 admin authorize/jwt callback 双源 union）：
 *   - userType=parent → orgScopeAll=true（家长视角，由 studentIds 兜底）
 *   - staff + super_admin → orgScopeAll=true
 *   - staff + 任意 scopeRole ∈ {hq_admin, hq_finance, hq_bd} → orgScopeAll=true
 *   - 其它：orgIds = UserOrganization.organizationId ∪ UserCampus.campus.organizationId
 *
 * Why 双源 union（与 auth.ts 严格对齐）：
 *   M0 backfill 只给 super_admin 自动挂 UserOrganization(HQ.hq_admin)；普通员工（sales/teacher/
 *   receptionist）的 UserOrganization 是空的，但他们通过 UserCampus 挂着 campus，campus 有
 *   organizationId 字段，那才是他们真正可见的 org 范围。如果只查 UserOrganization，普通员工
 *   将得到 orgIds=[]，下游的 assertCampusOrgAccess 会全部误拒（lessons #181 + M2.6 提醒：
 *   双源 union 是单租户期普通员工不被砸的根本保证）。
 *
 * Hq 角色判定 = 严格枚举三个常量，不要用 startsWith("hq_")（避免未来新增 hq_xxx 角色被无意纳入）
 *
 * 性能：单次 mini 写入路径上 1 次 db query（两表并行 findMany），可接受；批 5 改 token payload
 * 携带后此 helper 可弃用。
 */

import { prisma } from "./prisma";
import type { MiniAuthContext } from "./mini-auth";
import type { OrgScopeInput } from "./org-scope";

const HQ_SCOPE_ROLES = new Set(["hq_admin", "hq_finance", "hq_bd"]);

export async function getMiniOrgScope(ctx: MiniAuthContext): Promise<OrgScopeInput> {
  if (ctx.userType !== "staff") return { orgIds: [], orgScopeAll: true };
  if (ctx.roles.includes("super_admin")) return { orgIds: [], orgScopeAll: true };

  const [userOrgs, userCampuses] = await Promise.all([
    prisma.userOrganization.findMany({
      where: { userId: ctx.userId },
      select: { organizationId: true, scopeRole: true },
    }),
    prisma.userCampus.findMany({
      where: { userId: ctx.userId },
      select: { campus: { select: { organizationId: true } } },
    }),
  ]);

  const hasHq = userOrgs.some((u) => HQ_SCOPE_ROLES.has(u.scopeRole));
  if (hasHq) return { orgIds: [], orgScopeAll: true };

  const userOrgIds = userOrgs.map((u) => u.organizationId);
  const campusOrgIds = userCampuses
    .map((uc) => uc.campus?.organizationId)
    .filter((id): id is string => Boolean(id));
  const orgIds = Array.from(new Set([...userOrgIds, ...campusOrgIds]));
  return { orgIds, orgScopeAll: false };
}
