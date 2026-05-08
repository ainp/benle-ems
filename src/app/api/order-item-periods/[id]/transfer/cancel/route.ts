import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { cancelTransfer } from "@/services/period-transfer.service";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/order-item-periods/:id/transfer/cancel
 * - body: { transferId: string }
 * - 撤销 pending PeriodTransfer：upgrade 取消补差订单 / downgrade 拒绝 Refund
 * - same / 已 active 转期不可撤销（需走反向转期）
 */
async function handlePost(request: NextRequest, ctx: AuthContext, _params: RouteParams) {
  try {
    const body = await request.json().catch(() => ({}));
    const transferId = typeof body?.transferId === "string" ? body.transferId : null;
    if (!transferId) return error("VALIDATION_ERROR", "缺少 transferId");

    const result = await cancelTransfer(transferId, ctx.userId);
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "撤销转期失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "orders:write" });
