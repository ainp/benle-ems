import { prisma } from "@/lib/prisma";
import type { CreateOrderInput } from "@/schemas/order";
import { calculatePrice } from "./order-price.service";

// ========== 订单号生成 ==========

/** 生成唯一订单号：O + 年月日 + 6位序号 */
function generateOrderNo(): string {
  const d = new Date();
  const date = [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("");
  const seq = String(Math.floor(Math.random() * 999999)).padStart(6, "0");
  return `O${date}${seq}`;
}

// ========== 创建订单 ==========

/** 创建订单（事务：订单 + 订单项 + 优惠日志 + 课时记录 + Ledger） */
export async function createOrder(input: CreateOrderInput) {
  // 先计算价格
  const priceResult = await calculatePrice({
    items: input.items,
    goodsItems: input.goodsItems,
    studentId: input.studentId,
    campusId: input.campusId,
    combinationId: input.combinationId,
    couponIds: input.couponIds,
    promotionCode: input.promotionCode,
    adjustPrice: input.adjustPrice,
    depositIds: input.depositIds,
  });

  const orderNo = generateOrderNo();

  return prisma.$transaction(async (tx) => {
    // 1. 创建订单
    const order = await tx.order.create({
      data: {
        no: orderNo,
        studentId: input.studentId,
        campusId: input.campusId,
        leadId: input.leadId,
        sellerId: input.sellerId,
        totalPrice: priceResult.totalPrice,
        discountPrice: priceResult.discountPrice,
        adjustPrice: priceResult.adjustPrice,
        depositPrice: priceResult.depositPrice,
        payPrice: priceResult.payPrice,
        remark: input.remark,
        status: 0, // 待支付
      },
    });

    // 2. 创建订单项
    for (const item of priceResult.items) {
      await tx.orderItem.create({
        data: {
          orderId: order.id,
          courseId: item.courseId,
          skuId: item.skuId,
          goodsId: item.goodsId,
          courseName: item.courseName,
          skuName: item.skuName,
          period: item.period,
          quantity: item.quantity,
          seasonTag: item.seasonTag,
          originalPrice: item.originalPrice,
          combinationPrice: item.combinationPrice,
          couponPrice: item.couponPrice,
          promotionCodePrice: item.promotionCodePrice,
          adjustPrice: item.adjustPrice,
          payPrice: item.payPrice,
        },
      });
    }

    // 3. 记录优惠日志
    for (const log of priceResult.discountLogs) {
      await tx.discountLog.create({
        data: {
          orderId: order.id,
          ...log,
        },
      });
    }

    // 4. 标记优惠券已使用
    if (input.couponIds && input.couponIds.length > 0) {
      await tx.coupon.updateMany({
        where: { id: { in: input.couponIds } },
        data: {
          status: 2,
          orderId: order.id,
          dealTime: new Date(),
        },
      });
    }

    // 5. 标记优惠码已使用
    if (input.promotionCode) {
      await tx.promotionCode.updateMany({
        where: { code: input.promotionCode, status: 1 },
        data: {
          status: 2,
          orderId: order.id,
          studentId: input.studentId,
          dealTime: new Date(),
        },
      });
    }

    // 6. 抵扣定金
    if (
      input.depositIds &&
      input.depositIds.length > 0 &&
      priceResult.depositPrice > 0
    ) {
      await tx.deposit.updateMany({
        where: { id: { in: input.depositIds }, status: 1 },
        data: {
          status: 2,
          appliedOrderId: order.id,
          appliedAt: new Date(),
        },
      });
    }

    return order;
  });
}

