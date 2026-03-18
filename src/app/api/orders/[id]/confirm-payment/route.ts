import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { confirmPayment } from "@/services/order.service";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/orders/[id]/confirm-payment — 确认支付 */
async function handlePost(_request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const result = await confirmPayment(id);
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "确认支付失败";
    if (message.includes("不允许")) {
      return error("CONFLICT", message, 409);
    }
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "orders:write" });
