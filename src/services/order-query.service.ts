import { prisma } from "@/lib/prisma";
import type { UpdateOrderInput, OrderQueryInput } from "@/schemas/order";

// ========== 订单查询 ==========

/** 查询订单列表 */
export async function queryOrders(input: OrderQueryInput) {
  const {
    campusId,
    studentId,
    status,
    approvalStatus,
    keyword,
    startDate,
    endDate,
    page,
    pageSize,
    sellerId,
  } = input;
  const skip = (page - 1) * pageSize;

  const where: Record<string, unknown> = { deletedAt: null };
  if (campusId) where.campusId = campusId;
  if (studentId) where.studentId = studentId;
  if (status !== undefined) where.status = status;
  if (approvalStatus !== undefined) where.approvalStatus = approvalStatus;
  if (sellerId) where.sellerId = sellerId;
  if (startDate || endDate) {
    where.createdAt = {
      ...(startDate && { gte: new Date(startDate) }),
      ...(endDate && { lte: new Date(endDate + "T23:59:59") }),
    };
  }
  if (keyword) {
    where.OR = [
      { no: { contains: keyword, mode: "insensitive" } },
      { student: { name: { contains: keyword, mode: "insensitive" } } },
    ];
  }

  const [data, total] = await Promise.all([
    prisma.order.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        student: { select: { id: true, name: true } },
        campus: { select: { id: true, name: true } },
        seller: { select: { id: true, nickname: true } },
        items: {
          select: {
            id: true,
            courseName: true,
            skuName: true,
            period: true,
            originalPrice: true,
            payPrice: true,
          },
        },
        _count: { select: { agreements: true } },
      },
    }),
    prisma.order.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

// ========== 订单详情 ==========

/** 获取订单详情 */
export async function getOrderById(id: string) {
  return prisma.order.findUnique({
    where: { id, deletedAt: null },
    include: {
      student: { select: { id: true, name: true, mobile: true } },
      campus: { select: { id: true, name: true } },
      seller: { select: { id: true, nickname: true } },
      items: true,
      agreements: true,
      discountLogs: { orderBy: { createdAt: "asc" } },
      orderDiscounts: {
        select: {
          id: true,
          discountPolicyId: true,
          discountAmount: true,
          discountPolicy: {
            select: { name: true, type: true, value: true, description: true },
          },
        },
      },
      approval: {
        include: {
          approverUser: { select: { id: true, nickname: true } },
        },
      },
      classHours: {
        select: {
          id: true,
          period: true,
          periodRemains: true,
          tuition: true,
          tuitionRemains: true,
        },
      },
    },
  });
}

// ========== 订单更新 ==========

/** 更新订单 */
export async function updateOrder(id: string, input: UpdateOrderInput) {
  return prisma.order.update({
    where: { id },
    data: input,
  });
}

// ========== 订单取消 ==========

/** 取消订单 */
export async function cancelOrder(id: string) {
  const order = await prisma.order.findUnique({ where: { id } });
  if (!order) throw new Error("订单不存在");
  if (order.status === 10)
    throw new Error("已支付订单不能直接取消，请走退款流程");
  if (order.approvalStatus === 1)
    throw new Error("订单待审批中，请等待审批完成后再操作");

  return prisma.$transaction(async (tx) => {
    // 恢复优惠券
    await tx.coupon.updateMany({
      where: { orderId: id },
      data: { status: 1, orderId: null, dealTime: null },
    });
    // 恢复优惠码
    await tx.promotionCode.updateMany({
      where: { orderId: id },
      data: { status: 1, orderId: null, studentId: null, dealTime: null },
    });
    // 更新订单状态
    return tx.order.update({
      where: { id },
      data: { status: 30 },
    });
  });
}

// ========== 订单删除 ==========

/** 删除订单（软删除，仅允许取消状态） */
export async function deleteOrder(id: string) {
  const order = await prisma.order.findUnique({ where: { id } });
  if (!order) throw new Error("订单不存在");
  if (order.status === 10) throw new Error("已支付订单不允许删除");

  return prisma.order.update({
    where: { id },
    data: { deletedAt: new Date() },
  });
}
