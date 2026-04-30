// 订单支付确认服务
// 包含：确认支付（生成课时记录 + Ledger）

import { prisma } from "@/lib/prisma";
import { generateClassHoursForOrder } from "./class-hour-generator";

/** 确认支付（生成课时记录 + Ledger） */
export async function confirmPayment(orderId: string) {
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: orderId },
    });

    if (!order) throw new Error("订单不存在");
    if (order.status !== 0) throw new Error("订单状态不允许确认支付");

    // 更新订单状态
    await tx.order.update({
      where: { id: orderId },
      data: { status: 10, payTime: new Date() },
    });

    // 生成课时
    await generateClassHoursForOrder(tx, orderId, "order", orderId);

    return { success: true };
  });
}
