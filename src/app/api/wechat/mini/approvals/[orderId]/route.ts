/**
 * 小程序审批操作 API
 * POST { action: "approve" | "reject", comment? } → 执行审批
 */

import { NextRequest } from "next/server";
import { withMiniAuth, type MiniAuthContext } from "@/lib/mini-auth";
import { success, error, forbidden } from "@/lib/api-response";
import { approveOrder, rejectOrder } from "@/services/order-approval.service";
import { getMiniOrgScope } from "@/lib/mini-org-scope";

export const POST = withMiniAuth(async (
  request: NextRequest,
  ctx: MiniAuthContext,
  routeCtx: { params: Promise<{ orderId: string }> }
) => {
  // 审批操作仅员工可执行 —— 家长视角 getMiniOrgScope 返回 orgScopeAll=true 会让 service 层
  // org 守卫形同虚设；必须在路由层挡住，对齐 admin /api/orders/[id]/approve 的角色限制语义。
  if (ctx.userType !== "staff") return forbidden("仅员工可执行审批操作");

  const { orderId } = await routeCtx.params;
  const body = await request.json();
  const { action, comment } = body;

  if (action !== "approve" && action !== "reject") {
    return error("INVALID_ACTION", "action 必须是 approve 或 reject");
  }

  if (action === "reject" && !comment?.trim()) {
    return error("COMMENT_REQUIRED", "拒绝审批必须填写原因");
  }

  try {
    const orgScope = await getMiniOrgScope(ctx);
    if (action === "approve") {
      await approveOrder(orderId, ctx.userId, comment, orgScope);
    } else {
      await rejectOrder(orderId, ctx.userId, comment, orgScope);
    }
    // 审批结果通知已在 service 层异步触发

    return success({ message: action === "approve" ? "审批通过" : "已拒绝" });
  } catch (err) {
    console.error("[小程序审批] 操作失败:", err);
    return error("APPROVAL_ERROR", "审批操作失败", 500);
  }
});
