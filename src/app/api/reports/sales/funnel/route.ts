import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";
import { getDataScope } from "@/lib/data-scope";
import { getLeadFunnel } from "@/services/report-sales.service";

async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    let campusId: string | undefined;
    try {
      campusId = resolveCampusFilter(ctx, sp.get("campusId"));
    } catch (e) {
      if (e instanceof CampusForbiddenError) return error("FORBIDDEN", e.message, 403);
      throw e;
    }
    const scope = getDataScope({ isSuperAdmin: ctx.isSuperAdmin, roles: ctx.roles });
    const salesUserId = scope === "sales" ? ctx.userId : sp.get("salesUserId") || undefined;
    const data = await getLeadFunnel({ salesUserId, campusId });
    return success(data);
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "查询线索漏斗失败", 500);
  }
}

export const GET = withAuth(handleGet, { permission: "reports.sales:read" });
