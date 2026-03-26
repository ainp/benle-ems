import { prisma } from "@/lib/prisma";
import type { PaymentQueryInput } from "@/schemas/finance";

// ========== 编号生成 ==========

function generatePaymentNo(): string {
  const d = new Date();
  const date = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("");
  return `P${date}${String(Math.floor(Math.random() * 999999)).padStart(6, "0")}`;
}

// ========== 支付单 ==========

/** 为订单创建支付单 */
export async function createPaymentForOrder(orderId: string) {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) throw new Error("订单不存在");
  if (order.status !== 0) throw new Error("订单状态不允许创建支付");
  if (order.approvalStatus === 1) throw new Error("订单待审批，审批通过后才能创建支付");
  if (order.approvalStatus === 3) throw new Error("订单审批已被拒绝，无法创建支付");

  // 检查是否已有支付单
  const existing = await prisma.payment.findUnique({ where: { orderId } });
  if (existing) return existing;

  return prisma.payment.create({
    data: {
      no: generatePaymentNo(),
      orderId,
      price: order.payPrice,
      status: 0,
      expireTime: new Date(Date.now() + 30 * 60 * 1000), // 30分钟过期
    },
  });
}

/** 查询支付单列表 */
export async function queryPayments(input: PaymentQueryInput) {
  const { orderId, status, startDate, endDate, campusId, page, pageSize } = input;
  const skip = (page - 1) * pageSize;

  const where: Record<string, unknown> = {};
  if (orderId) where.orderId = orderId;
  if (status !== undefined) where.status = status;
  if (campusId) where.order = { campusId };
  if (startDate || endDate) {
    where.createdAt = {
      ...(startDate && { gte: new Date(startDate) }),
      ...(endDate && { lte: new Date(endDate + "T23:59:59") }),
    };
  }

  const [data, total] = await Promise.all([
    prisma.payment.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        order: {
          select: {
            id: true,
            no: true,
            student: { select: { id: true, name: true } },
            campus: { select: { id: true, name: true } },
          },
        },
        app: { select: { id: true, name: true } },
        _count: { select: { refunds: true } },
      },
    }),
    prisma.payment.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

/** 模拟支付成功回调（开发用） */
export async function simulatePaymentSuccess(paymentId: string) {
  return prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({ where: { id: paymentId } });
    if (!payment) throw new Error("支付单不存在");
    if (payment.status !== 0) throw new Error("支付单状态不允许");

    // 检查关联订单的审批状态
    const relatedOrder = await tx.order.findUnique({ where: { id: payment.orderId }, select: { approvalStatus: true } });
    if (relatedOrder?.approvalStatus === 1) throw new Error("订单待审批，审批通过后才能支付");
    if (relatedOrder?.approvalStatus === 3) throw new Error("订单审批已被拒绝，无法支付");

    // 更新支付单
    await tx.payment.update({
      where: { id: paymentId },
      data: {
        status: 10,
        successTime: new Date(),
        channelCode: "mock",
        channelOrderNo: `MOCK_${Date.now()}`,
      },
    });

    // 更新订单状态
    await tx.order.update({
      where: { id: payment.orderId },
      data: { status: 10, payTime: new Date() },
    });

    // 获取订单项并生成课时（复用 confirmPayment 逻辑的简化版）
    const order = await tx.order.findUnique({
      where: { id: payment.orderId },
      include: { items: true },
    });

    if (order) {
      for (const item of order.items) {
        if (!item.courseId || !item.skuId) continue; // 商品项无课时

        const course = await tx.course.findUnique({
          where: { id: item.courseId },
          select: { categoryId: true },
        });

        let rootCategoryId = course?.categoryId;
        if (rootCategoryId) {
          const cat = await tx.courseCategory.findUnique({
            where: { id: rootCategoryId },
            select: { parentId: true },
          });
          if (cat?.parentId) rootCategoryId = cat.parentId;
        }

        const unitPrice = item.period > 0 ? Math.round(item.payPrice / item.period) : 0;

        const classHour = await tx.classHour.create({
          data: {
            studentId: order.studentId,
            campusId: order.campusId,
            leadId: order.leadId,
            orderId: order.id,
            courseId: item.courseId,
            rootCategoryId,
            seasonTag: item.seasonTag,
            periodType: 1,
            period: item.period,
            periodRemains: item.period,
            tuition: item.payPrice,
            tuitionRemains: item.payPrice,
            unitPrice,
          },
        });

        await tx.classHourLedger.create({
          data: {
            classHourId: classHour.id,
            entryType: "PURCHASE",
            delta: item.period,
            balanceAfter: item.period,
            sourceType: "payment",
            sourceId: payment.id,
            description: `支付完成：${item.courseName} ${item.period}课时`,
          },
        });
      }

    }

    return { success: true };
  });
}
