// 订单支付确认服务
// 包含：确认支付（生成课时记录 + Ledger）

import { prisma } from "@/lib/prisma";

/** 确认支付（生成课时记录 + Ledger） */
export async function confirmPayment(orderId: string) {
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: { items: true },
    });

    if (!order) throw new Error("订单不存在");
    if (order.status !== 0) throw new Error("订单状态不允许确认支付");
    if (order.approvalStatus === 1) throw new Error("订单待审批，审批通过后才能确认支付");
    if (order.approvalStatus === 3) throw new Error("订单审批已被拒绝，无法确认支付");

    // 更新订单状态
    await tx.order.update({
      where: { id: orderId },
      data: { status: 10, payTime: new Date() },
    });

    // 为每个课程订单项生成课时记录（商品项跳过）
    for (const item of order.items) {
      if (!item.courseId || !item.skuId) continue; // 商品项无课时

      // 查询课程获取分类
      const course = await tx.course.findUnique({
        where: { id: item.courseId },
        select: { categoryId: true },
      });

      // 查询根分类
      let rootCategoryId = course?.categoryId;
      if (rootCategoryId) {
        const cat = await tx.courseCategory.findUnique({
          where: { id: rootCategoryId },
          select: { parentId: true },
        });
        if (cat?.parentId) rootCategoryId = cat.parentId;
      }

      const unitPrice =
        item.period > 0 ? Math.round(item.payPrice / item.period) : 0;

      const classHour = await tx.classHour.create({
        data: {
          studentId: order.studentId,
          campusId: order.campusId,
          leadId: order.leadId,
          orderId: order.id,
          courseId: item.courseId,
          rootCategoryId,
          seasonTag: item.seasonTag,
          periodType: 1, // 正价
          period: item.period,
          periodRemains: item.period,
          tuition: item.payPrice,
          tuitionRemains: item.payPrice,
          unitPrice,
        },
      });

      // 写入 Ledger
      await tx.classHourLedger.create({
        data: {
          classHourId: classHour.id,
          entryType: "PURCHASE",
          delta: item.period,
          balanceAfter: item.period,
          sourceType: "order",
          sourceId: order.id,
          description: `购课：${item.courseName} ${item.period}课时`,
        },
      });
    }

    return { success: true };
  });
}
