import { NextRequest } from "next/server";
import { paginated, error } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { getDataScope } from "@/lib/data-scope";
import { getUnfollowedLeads, type UnfollowedType } from "@/services/lead-board.service";

const VALID_TYPES: UnfollowedType[] = [
  "all",
  "overdueFirstTouch",
  "overdueFollowUp",
  "explicitUntouched",
];

async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const campusId = sp.get("campusId");
    if (!campusId) return error("VALIDATION_ERROR", "campusId 必填");

    const typeRaw = sp.get("type") || "all";
    const type = (VALID_TYPES as string[]).includes(typeRaw)
      ? (typeRaw as UnfollowedType)
      : "all";

    const page = Math.max(1, parseInt(sp.get("page") || "1", 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(sp.get("pageSize") || "20", 10) || 20));

    const scope = getDataScope(ctx);
    const salesUserId = scope === "sales" ? ctx.userId : null;

    const result = await getUnfollowedLeads(
      { campusId, salesUserId, orgScope: { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll } },
      { type, page, pageSize },
    );
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "marketing:read" });
