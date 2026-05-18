import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";
import { getInFlight } from "@/services/report-finance.service";

/** GET /api/reports/finance/in-flight?campusId= */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    let campusId: string | undefined;
    try {
      campusId = resolveCampusFilter(ctx, request.nextUrl.searchParams.get("campusId"));
    } catch (e) {
      if (e instanceof CampusForbiddenError) return error("FORBIDDEN", e.message, 403);
      throw e;
    }
    const data = await getInFlight(campusId);
    return success(data);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询在途资金失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "reports.finance:read" });
