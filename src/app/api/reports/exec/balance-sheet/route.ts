import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";
import { getCampusBalanceSheet } from "@/services/report-exec-balance-sheet.service";

async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    let campusId: string | undefined;
    try {
      campusId = resolveCampusFilter(ctx, request.nextUrl.searchParams.get("campusId"));
    } catch (e) {
      if (e instanceof CampusForbiddenError) return error("FORBIDDEN", e.message, 403);
      throw e;
    }
    const data = await getCampusBalanceSheet(campusId, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(data);
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "查询学员资产负债表失败", 500);
  }
}

export const GET = withAuth(handleGet, { permission: "reports.exec:read" });
