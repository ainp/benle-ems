import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { approvePeriodRefund } from "@/services/finance-refund.service";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/refunds/:id/approve-period — 审批通过按期退费 */
async function handlePost(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const comment: string | undefined = body?.comment;
    const result = await approvePeriodRefund(id, ctx.userId, comment, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(result);
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "审批失败", 500);
  }
}

export const POST = withAuth(handlePost, { permission: "finance:write" });
