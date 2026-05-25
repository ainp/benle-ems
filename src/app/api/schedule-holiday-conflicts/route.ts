import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { scanHolidayConflicts } from "@/services/holiday-conflict.service";

/** GET /api/schedule-holiday-conflicts?year=2026&includeDismissed=true */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const yearStr = sp.get("year");
    const year = yearStr ? parseInt(yearStr, 10) : undefined;
    const includeDismissed = sp.get("includeDismissed") === "true";
    const items = await scanHolidayConflicts({ orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll }, { year, includeDismissed });
    return success(items);
  } catch (e) {
    const msg = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", msg, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "settings:read" });
