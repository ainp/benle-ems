/**
 * Settlement 路由共享辅助：scope 构造 + 准入校验
 *
 * 抽出原因：Next.js 15 route.ts 仅允许 export HTTP 动词等合法 Route 字段，
 *   buildSettlementScope / assertCanAccessSettlements 此前在 route.ts 直接 export
 *   prod build 报「不是合法 Route export」类型错误（dev 缓存未捕获）。
 */

import type { AuthContext } from "@/lib/with-auth";
import {
  FranchiseSettlementError,
  type FranchiseSettlementScope,
} from "@/services/franchise-settlement.service";

export function buildSettlementScope(ctx: AuthContext): FranchiseSettlementScope {
  return {
    isHq: ctx.orgScopeAll,
    isHqFinance: ctx.isHqFinance,
    orgIds: ctx.orgIds,
    userId: ctx.userId,
  };
}

const FRANCHISEE_SCOPE_ROLES = new Set(["franchisee_owner", "franchisee_admin"]);

/**
 * 准入：仅 HQ 视角（orgScopeAll = hq_*）或 franchisee 视角（scopeRoles 含 franchisee_*）可访问。
 *
 * Why 不能直接用 ctx.orgIds.length>0：普通校区员工（sales/teacher）的 orgIds 会包含 HQ.id
 *   （来自 userCampuses.campus.organizationId 推导），用 orgIds 判定会让 sales 看到 settlements 路由。
 */
export function assertCanAccessSettlements(ctx: AuthContext) {
  if (ctx.orgScopeAll) return;
  if ((ctx.scopeRoles ?? []).some((r) => FRANCHISEE_SCOPE_ROLES.has(r))) return;
  throw new FranchiseSettlementError("无权访问加盟商月结", "FORBIDDEN");
}
