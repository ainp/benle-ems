import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { calculatePrice } from "@/services/order-price.service";
import { success, error, notFound } from "@/lib/api-response";
import { withOrgScope } from "@/lib/org-scope";

type RouteParams = { params: Promise<{ id: string }> };

/** POST: 基于现有订单项 + 新优惠政策重新计算价格（预览） */
async function handlePost(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    const orgScope = { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll };

    // 查询现有订单（带期明细）+ org 行级过滤
    const order = await prisma.order.findFirst({
      where: withOrgScope({ id }, orgScope),
      include: { items: { include: { periods: { orderBy: { seqNo: "asc" } } } } },
    });
    if (!order) return notFound("订单不存在");
    if (order.status !== 0 || order.approvalStatus !== 3) {
      return error("VALIDATION_ERROR", "仅审批被拒绝的订单可重新计算");
    }

    // 从现有订单项重建计算输入（带期明细）
    type SeasonCode = "spring" | "summer" | "autumn" | "winter";
    const courseItems = order.items
      .filter((i) => i.skuId)
      .map((i) => ({
        skuId: i.skuId!,
        quantity: i.quantity,
        periods: i.periods.map((p) => ({
          seqNo: p.seqNo,
          season: p.season as SeasonCode,
          seasonYear: p.seasonYear,
          classId: p.classId,
        })),
      }));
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
    }, orgScope);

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
