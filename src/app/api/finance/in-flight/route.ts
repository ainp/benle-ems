import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { queryInFlightSummary } from "@/services/finance.service";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";
import { success, error } from "@/lib/api-response";

/** GET /api/finance/in-flight — 在途资金看板（Order.status=5 汇总） */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const { searchParams } = new URL(request.url);
    let campusId: string | undefined;
    try {
      campusId = resolveCampusFilter(ctx, searchParams.get("campusId"));
    } catch (e) {
      if (e instanceof CampusForbiddenError) return error("FORBIDDEN", e.message, 403);
      throw e;
    }
    const data = await queryInFlightSummary({ orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll }, campusId);
    return success(data);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询在途资金失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "finance:read" });
