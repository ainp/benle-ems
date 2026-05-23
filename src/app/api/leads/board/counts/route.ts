import { NextRequest } from "next/server";
import { success, error } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { getDataScope } from "@/lib/data-scope";
import { getLeadBoardCounts } from "@/services/lead-board.service";

async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const campusId = request.nextUrl.searchParams.get("campusId");
    if (!campusId) return error("VALIDATION_ERROR", "campusId 必填");

    const scope = getDataScope(ctx);
    const salesUserId = scope === "sales" ? ctx.userId : null;

    const counts = await getLeadBoardCounts({
      campusId,
      salesUserId,
      orgScope: { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll },
    });
    return success(counts);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "marketing:read" });
