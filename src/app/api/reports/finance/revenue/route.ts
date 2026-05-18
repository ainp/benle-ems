import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";
import { parseRange } from "@/lib/date-range";
import { getRevenueDaily } from "@/services/report-finance.service";

/** GET /api/reports/finance/revenue?from=&to=&campusId= */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const range = parseRange({ from: sp.get("from"), to: sp.get("to") });
    if (!range) return error("BAD_REQUEST", "from / to 参数缺失或非法", 400);

    let campusId: string | undefined;
    try {
      campusId = resolveCampusFilter(ctx, sp.get("campusId"));
    } catch (e) {
      if (e instanceof CampusForbiddenError) return error("FORBIDDEN", e.message, 403);
      throw e;
    }

    const data = await getRevenueDaily({ campusId, range });
    return success(data);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询营收日报失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "reports.finance:read" });
