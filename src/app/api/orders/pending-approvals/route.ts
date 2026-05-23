import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { queryPendingApprovals } from "@/services/order-approval.service";
import { success, error } from "@/lib/api-response";

/** GET: 查询待我审批的订单 */
async function handleGet(_request: NextRequest, ctx: AuthContext) {
  try {
    const data = await queryPendingApprovals(ctx.userId, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(data);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "orders:read" });
