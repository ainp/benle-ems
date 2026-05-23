import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { approveOrder, rejectOrder } from "@/services/order-approval.service";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/** POST: 审批操作（通过/拒绝） */
async function handlePost(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id: orderId } = await params;
    const body = await request.json();
    const { action, comment } = body as {
      action: "approve" | "reject";
      comment?: string;
    };

    if (!action || !["approve", "reject"].includes(action)) {
      return error("VALIDATION_ERROR", "action 必须为 approve 或 reject");
    }

    if (action === "reject" && !comment) {
      return error("VALIDATION_ERROR", "拒绝时必须填写原因");
    }

    const orgScope = { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll };
    if (action === "approve") {
      await approveOrder(orderId, ctx.userId, comment, orgScope);
    } else {
      await rejectOrder(orderId, ctx.userId, comment!, orgScope);
    }

    return success(null);
  } catch (e) {
    const message = e instanceof Error ? e.message : "审批操作失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "orders:write" });
