import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/payments/[id]/status — 轮询支付状态 */
async function handleGet(_request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const payment = await prisma.payment.findUnique({
      where: { id },
      select: { status: true, reviewStatus: true, payMethod: true },
    });
    if (!payment) return error("NOT_FOUND", "支付单不存在", 404);
    return success(payment);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "orders:read" });
