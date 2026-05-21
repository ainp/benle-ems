import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error, paginated, serverError, forbidden } from "@/lib/api-response";
import {
  listSettlements,
  generateSettlement,
  FranchiseSettlementError,
  type FranchiseSettlementScope,
} from "@/services/franchise-settlement.service";
import {
  listSettlementsSchema,
  generateSettlementSchema,
} from "@/schemas/franchise-settlement";

/**
 * /api/franchise-settlements — 加盟商月度分润（M3.2）
 *
 * 访问准入：登录 + (orgScopeAll || orgIds.length>0)
 *   - HQ（hq_admin/hq_finance/super_admin）→ orgScopeAll=true 看全部 + 可执行所有动作
 *   - franchisee_owner/admin → orgIds 限定可见 + 仅 confirm/markPaid/markDispute
 *   - 普通校区员工 sales/teacher → 既无 orgScopeAll 也无 orgIds 直接 403
 */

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

function mapServiceError(e: unknown) {
  if (e instanceof FranchiseSettlementError) {
    const status =
      e.code === "FORBIDDEN" ? 403 :
      e.code === "NOT_FOUND" ? 404 :
      e.code === "ALREADY_EXISTS" || e.code === "INVALID_STATE" ? 409 :
      400;
    if (status === 403) return forbidden(e.message);
    return error(e.code, e.message, status);
  }
  return null;
}

async function handleGet(req: NextRequest, ctx: AuthContext) {
  try {
    assertCanAccessSettlements(ctx);
  } catch (e) {
    const mapped = mapServiceError(e);
    if (mapped) return mapped;
    return serverError(e, "无权访问");
  }
  try {
    const sp = req.nextUrl.searchParams;
    const parsed = listSettlementsSchema.safeParse({
      organizationId: sp.get("organizationId") ?? undefined,
      periodMonth: sp.get("periodMonth") ?? undefined,
      status: sp.get("status") ?? undefined,
      page: sp.get("page") ?? undefined,
      pageSize: sp.get("pageSize") ?? undefined,
    });
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      const code = first?.code === "unrecognized_keys" ? "FORBIDDEN_FIELD" : "VALIDATION_ERROR";
      return error(code, first?.message ?? "查询参数不合法");
    }
    const res = await listSettlements(parsed.data, buildSettlementScope(ctx));
    return paginated(res.rows, res.total, res.page, res.pageSize);
  } catch (e) {
    const mapped = mapServiceError(e);
    if (mapped) return mapped;
    return serverError(e, "查询月结失败");
  }
}

async function handlePost(req: NextRequest, ctx: AuthContext) {
  try {
    assertCanAccessSettlements(ctx);
  } catch (e) {
    const mapped = mapServiceError(e);
    if (mapped) return mapped;
    return serverError(e, "无权访问");
  }
  try {
    const body = await req.json();
    const parsed = generateSettlementSchema.safeParse(body);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      const code = first?.code === "unrecognized_keys" ? "FORBIDDEN_FIELD" : "VALIDATION_ERROR";
      return error(code, first?.message ?? "生成参数不合法");
    }
    const row = await generateSettlement(parsed.data, buildSettlementScope(ctx));
    return success(row);
  } catch (e) {
    const mapped = mapServiceError(e);
    if (mapped) return mapped;
    return serverError(e, "生成月结失败");
  }
}

export const GET = withAuth(handleGet);
export const POST = withAuth(handlePost);
