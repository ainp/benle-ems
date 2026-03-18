import { prisma } from "@/lib/prisma";
import type { CreateRefundInput, RefundQueryInput } from "@/schemas/finance";

// ========== 编号生成 ==========

function generateRefundNo(): string {
  const d = new Date();
  const date = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("");
  return `R${date}${String(Math.floor(Math.random() * 999999)).padStart(6, "0")}`;
}

// ========== 退款 ==========

/** 创建退款申请 */
export async function createRefund(input: CreateRefundInput) {
  const payment = await prisma.payment.findUnique({ where: { id: input.paymentId } });
  if (!payment) throw new Error("支付单不存在");
  if (payment.status !== 10) throw new Error("仅已支付的订单可以退款");

  // 检查退款总额不超过支付金额
  const refunded = await prisma.refund.aggregate({
    where: { paymentId: input.paymentId, status: { in: [0, 10] } },
    _sum: { refundPrice: true },
  });
  const totalRefunded = (refunded._sum.refundPrice || 0) + input.refundPrice;
  if (totalRefunded > payment.price) throw new Error("退款总额不能超过支付金额");

  return prisma.refund.create({
    data: {
      no: generateRefundNo(),
      paymentId: input.paymentId,
      refundPrice: input.refundPrice,
      reason: input.reason,
      status: 0,
    },
  });
}

/** 查询退款列表 */
export async function queryRefunds(input: RefundQueryInput) {
  const { paymentId, status, campusId, page, pageSize } = input;
  const skip = (page - 1) * pageSize;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const where: Record<string, any> = {};
  if (paymentId) where.paymentId = paymentId;
  if (status !== undefined) where.status = status;
  // 通过 payment → order → campusId 过滤
  if (campusId) where.payment = { order: { campusId } };

  const [data, total] = await Promise.all([
    prisma.refund.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        payment: {
          select: {
            id: true,
            no: true,
            price: true,
            order: {
              select: {
                id: true,
                no: true,
                student: { select: { name: true } },
              },
            },
          },
        },
      },
    }),
    prisma.refund.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

/** 确认退款成功（模拟） */
export async function confirmRefund(refundId: string) {
  return prisma.$transaction(async (tx) => {
    const refund = await tx.refund.findUnique({
      where: { id: refundId },
      include: { payment: true },
    });
    if (!refund) throw new Error("退款记录不存在");
    if (refund.status !== 0) throw new Error("退款状态不允许");

    await tx.refund.update({
      where: { id: refundId },
      data: { status: 10, successTime: new Date() },
    });

    // 检查是否全额退款
    const allRefunds = await tx.refund.aggregate({
      where: { paymentId: refund.paymentId, status: 10 },
      _sum: { refundPrice: true },
    });
    const totalRefunded = (allRefunds._sum.refundPrice || 0) + refund.refundPrice;

    if (totalRefunded >= refund.payment.price) {
      await tx.payment.update({
        where: { id: refund.paymentId },
        data: { status: 20 },
      });
    }

    return { success: true };
  });
}
