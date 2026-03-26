import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { calculatePrice } from "@/services/order-price.service";
import { success, error, notFound } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/** POST: 基于现有订单项 + 新优惠政策重新计算价格（预览） */
async function handlePost(request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();

    // 查询现有订单
    const order = await prisma.order.findUnique({
      where: { id },
      include: { items: true },
    });
    if (!order) return notFound("订单不存在");
    if (order.status !== 0 || order.approvalStatus !== 3) {
      return error("VALIDATION_ERROR", "仅审批被拒绝的订单可重新计算");
    }

    // 从现有订单项重建计算输入
    const courseItems = order.items
      .filter((i) => i.skuId)
      .map((i) => ({ skuId: i.skuId!, quantity: i.quantity }));
    const goodsItems = order.items
      .filter((i) => i.goodsId && !i.skuId)
      .map((i) => ({ goodsId: i.goodsId!, quantity: i.quantity }));

    const priceResult = await calculatePrice({
      items: courseItems,
      goodsItems,
      studentId: order.studentId,
      campusId: order.campusId,
      discountPolicyIds: body.discountPolicyIds ?? [],
      discountPolicyAmounts: body.discountPolicyAmounts ?? {},
      adjustPrice: 0,
      depositIds: [],
    });

    return success({
      totalPrice: priceResult.totalPrice,
      discountPrice: priceResult.discountPrice,
      adjustPrice: priceResult.adjustPrice,
      depositPrice: priceResult.depositPrice,
      payPrice: priceResult.payPrice,
      discountLogs: priceResult.discountLogs,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "计算失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "orders:write" });
