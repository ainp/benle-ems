import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";
import { parseRange } from "@/lib/date-range";
import { getVisitConversion, getVisitConversionBySource, getVisitConversionBySales } from "@/services/report-sales.service";

async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const range = parseRange({ from: sp.get("from"), to: sp.get("to") });
    if (!range) return error("BAD_REQUEST", "from / to 缺失或非法", 400);
    let campusId: string | undefined;
    try {
      campusId = resolveCampusFilter(ctx, sp.get("campusId"));
    } catch (e) {
      if (e instanceof CampusForbiddenError) return error("FORBIDDEN", e.message, 403);
      throw e;
    }
    const [overall, bySource, bySales] = await Promise.all([
      getVisitConversion(range, campusId),
      getVisitConversionBySource(range, campusId),
      getVisitConversionBySales(range, campusId),
    ]);
    return success({ ...overall, bySource, bySales });
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "查询到访转化失败", 500);
  }
}

export const GET = withAuth(handleGet, { permission: "reports.sales:read" });
