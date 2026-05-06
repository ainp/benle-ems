import { prisma } from "@/lib/prisma";
import type { UpdateOrderInput, OrderQueryInput, CancelOrderInput } from "@/schemas/order";
import type { CancelReasonCode } from "@/lib/order-cancel-reasons";
import { isPhase2EnabledForCampus } from "@/lib/feature-flags";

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
        seller: { select: { id: true, nickname: true, status: true, deletedAt: true, successor: { select: { id: true, nickname: true } } } },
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
        payment: { select: { id: true, status: true, reviewStatus: true, payMethod: true } },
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
  const order = await prisma.order.findUnique({
    where: { id, deletedAt: null },
    include: {
      student: { select: { id: true, name: true, mobile: true } },
      campus: { select: { id: true, name: true } },
      seller: { select: { id: true, nickname: true, status: true, deletedAt: true, successor: { select: { id: true, nickname: true } } } },
      items: {
        include: {
          periods: {
            orderBy: { seqNo: "asc" },
            include: {
              textbookGoods: { select: { id: true, name: true } },
              class: { select: { id: true, no: true, name: true } },
            },
          },
        },
      },
      agreements: { orderBy: [{ sequenceNo: "asc" }, { createdAt: "asc" }] },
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
      cancelledBy: { select: { id: true, nickname: true, username: true } },
      classHours: {
        select: {
          id: true,
          period: true,
          periodRemains: true,
          tuition: true,
          tuitionRemains: true,
        },
      },
      payment: {
        select: {
          id: true,
          no: true,
          status: true,
          payMethod: true,
          subChannel: true,
          reviewStatus: true,
          reviewComment: true,
          reviewer: { select: { id: true, nickname: true } },
          reviewTime: true,
          proofImages: true,
          successTime: true,
        },
      },
    },
  });
  if (!order) return null;

  // 附加：涉及本订单课时的退款记录（只读展示）
  const chIds = new Set(order.classHours.map((ch) => ch.id));
  const refundRows = chIds.size === 0 || !order.studentId
    ? []
    : await prisma.refund.findMany({
        where: { refundType: 1, studentId: order.studentId },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          no: true,
          refundPeriods: true,
          refundPrice: true,
          approvalStatus: true,
          createdAt: true,
          approvedAt: true,
          reason: true,
          plan: true,
          course: { select: { id: true, name: true } },
          operator: { select: { id: true, nickname: true } },
          approver: { select: { id: true, nickname: true } },
        },
      });

  // 过滤出本订单 ClassHour 被涉及的退款，并汇总每笔退款在本订单中的课时/金额
  type PlanItem = { classHourId: string; periods: number; unitPrice: number; amount: number };
  const orderRefunds = refundRows
    .map((r) => {
      const plan = (r.plan as unknown as PlanItem[] | null) ?? [];
      const hits = plan.filter((p) => chIds.has(p.classHourId));
      if (hits.length === 0) return null;
      const periodsInOrder = hits.reduce((s, p) => s + p.periods, 0);
      const amountInOrder = hits.reduce((s, p) => s + p.amount, 0);
      return {
        id: r.id,
        no: r.no,
        refundPeriods: r.refundPeriods,
        refundPrice: r.refundPrice,
        approvalStatus: r.approvalStatus,
        createdAt: r.createdAt,
        approvedAt: r.approvedAt,
        reason: r.reason,
        course: r.course,
        operator: r.operator,
        approver: r.approver,
        periodsInOrder,
        amountInOrder,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  // 附加：取消审计日志（仅当订单已取消时）
  const cancelLog = order.cancelledAt
    ? await prisma.orderStatusLog.findFirst({
        where: { orderId: id, toStatus: 30 },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          fromStatus: true,
          reasonCode: true,
          reason: true,
          metadata: true,
          createdAt: true,
          operator: { select: { id: true, nickname: true, username: true } },
        },
      })
    : null;

  return { ...order, refunds: orderRefunds, cancelLog };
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

export interface CancelOrderContext {
  /** 操作人 userId；系统自动取消（payment_timeout/approval_rejected）传 null */
  operatorId: string | null;
}

export type CancelOrderServiceInput = CancelOrderInput | {
  reasonCode: CancelReasonCode;
  reason: string;
};

/**
 * 取消订单
 * - 前端入口走 cancelOrderSchema（含 confirmText="CANCEL" 二次确认）
 * - 系统自动入口（如 Phase 2 cron / 审批拒绝）直接传 reasonCode + reason
 * - Payment.status: 0 → 30（已关闭，不再写 20=已退款）
 * - 审计：写一条 OrderStatusLog（含 metadata 副作用快照），写失败 = 整事务回滚
 */
export async function cancelOrder(
  id: string,
  input: CancelOrderServiceInput,
  ctx: CancelOrderContext,
) {
  const order = await prisma.order.findUnique({
    where: { id },
    include: {
      student: { select: { name: true } },
      items: { select: { courseName: true }, take: 1 },
    },
  });
  if (!order) throw new Error("订单不存在");
  if (order.status === 30) throw new Error("订单已取消，请勿重复操作");
  if (order.status === 10)
    throw new Error("已支付订单不能直接取消，请走退款流程");
  if (order.approvalStatus === 1)
    throw new Error("订单待审批中，请等待审批完成后再操作");

  // 灰度判断：Phase 2 开启 + 校区在白名单 → 走"软冻结+撤销窗口"模式
  // 否则走 Phase 1 老路径（立即真释放副作用）
  const usePhase2 = isPhase2EnabledForCampus(order.campusId);

  return prisma.$transaction(async (tx) => {
    // 1) 收集副作用快照（id + 金额）—— 用于审计 metadata、前端取消提示、业务数据回滚
    const couponsToRelease = await tx.coupon.findMany({
      where: { orderId: id }, select: { id: true, discountPrice: true },
    });
    const promotionCodesToRelease = await tx.promotionCode.findMany({
      where: { orderId: id }, select: { id: true, discountPrice: true },
    });
    const depositsToRelease = await tx.deposit.findMany({
      where: { appliedOrderId: id, status: 2 }, select: { id: true, amount: true },
    });
    const paymentsToClose = await tx.payment.findMany({
      where: { orderId: id, status: 0 }, select: { id: true, price: true },
    });
    const sumAmount = (
      arr: { discountPrice?: number | null; amount?: number; price?: number }[],
      key: "discountPrice" | "amount" | "price",
    ) => arr.reduce((s, r) => s + ((r as Record<string, number | null | undefined>)[key] ?? 0), 0);
    const releasedCouponAmount = sumAmount(couponsToRelease, "discountPrice");
    const releasedPromotionCodeAmount = sumAmount(promotionCodesToRelease, "discountPrice");
    const releasedDepositAmount = sumAmount(depositsToRelease, "amount");
    const closedPaymentAmount = sumAmount(paymentsToClose, "price");
    const now = new Date();

    if (usePhase2) {
      // ===== Phase 2：软冻结模式（撤销窗口 15 分钟内可恢复）=====
      // Coupon/PromotionCode/Deposit 状态保持原值，仅打 pendingReleaseAt 标记
      // 列表/详情接口必须过滤 pendingReleaseAt 非空的记录（视同已使用）
      // Payment 立即 status=30（防止用户继续支付），但加 pendingReleaseAt，撤销时恢复
      await tx.coupon.updateMany({
        where: { orderId: id },
        data: { pendingReleaseAt: now },
      });
      await tx.promotionCode.updateMany({
        where: { orderId: id },
        data: { pendingReleaseAt: now },
      });
      await tx.deposit.updateMany({
        where: { appliedOrderId: id, status: 2 },
        data: { pendingReleaseAt: now },
      });
      await tx.payment.updateMany({
        where: { orderId: id, status: 0 },
        data: { status: 30, pendingReleaseAt: now },
      });
    } else {
      // ===== Phase 1：硬释放模式（兼容老路径）=====
      await tx.coupon.updateMany({
        where: { orderId: id },
        data: { status: 1, orderId: null, dealTime: null },
      });
      await tx.promotionCode.updateMany({
        where: { orderId: id },
        data: { status: 1, orderId: null, studentId: null, dealTime: null },
      });
      await tx.deposit.updateMany({
        where: { appliedOrderId: id, status: 2 },
        data: { status: 1, appliedOrderId: null, appliedAt: null },
      });
      await tx.payment.updateMany({
        where: { orderId: id, status: 0 },
        data: { status: 30 },
      });
    }

    // 6) 更新订单状态 + 取消审计字段
    const updated = await tx.order.update({
      where: { id },
      data: {
        status: 30,
        cancelledAt: now,
        cancelReasonCode: input.reasonCode,
        cancelReason: input.reason,
        cancelledById: ctx.operatorId,
      },
    });

    // 7) 写审计日志（写失败会自动回滚整个事务，保证审计完整性）
    await tx.orderStatusLog.create({
      data: {
        orderId: id,
        fromStatus: order.status,
        toStatus: 30,
        reasonCode: input.reasonCode,
        reason: input.reason,
        operatorId: ctx.operatorId,
        metadata: {
          releasedCouponIds: couponsToRelease.map((c) => c.id),
          releasedPromotionCodeIds: promotionCodesToRelease.map((p) => p.id),
          releasedDepositIds: depositsToRelease.map((d) => d.id),
          closedPaymentIds: paymentsToClose.map((p) => p.id),
          releasedCouponAmount,
          releasedPromotionCodeAmount,
          releasedDepositAmount,
          closedPaymentAmount,
          mode: usePhase2 ? "soft_freeze" : "hard_release",
        },
      },
    });

    // 8) 写 Outbox 事件（异步通知 + Lead 重算）
    //    payload 含完整事实快照（studentName/courseName/payPrice），handler 不需要回查 DB
    //    事务内写入，cron worker 后续拉取并分发；写失败 = 整事务回滚
    await tx.outboxEvent.create({
      data: {
        topic: "order.cancelled",
        payload: {
          orderId: id,
          orderNo: order.no,
          studentId: order.studentId,
          studentName: order.student.name,
          firstCourseName: order.items[0]?.courseName ?? "课程",
          payPrice: order.payPrice, // 订单实付金额（分）
          campusId: order.campusId,
          leadId: order.leadId,
          fromStatus: order.status,
          cancelledById: ctx.operatorId,
          reasonCode: input.reasonCode,
          reason: input.reason,
          releasedAmounts: {
            coupon: releasedCouponAmount,
            promotionCode: releasedPromotionCodeAmount,
            deposit: releasedDepositAmount,
            payment: closedPaymentAmount,
          },
          occurredAt: now.toISOString(),
        },
      },
    });

    // 返回订单 + 金额摘要（前端 toast 根据释放定金额提示用户）
    return {
      ...updated,
      releasedAmounts: {
        coupon: releasedCouponAmount,
        promotionCode: releasedPromotionCodeAmount,
        deposit: releasedDepositAmount,
        payment: closedPaymentAmount,
      },
    };
  });
}

/** 查询订单取消审计记录（详情页"取消记录"区块用） */
export async function getOrderCancelLog(orderId: string) {
  return prisma.orderStatusLog.findFirst({
    where: { orderId, toStatus: 30 },
    orderBy: { createdAt: "desc" },
    include: {
      operator: { select: { id: true, nickname: true, username: true } },
    },
  });
}

/** 撤销窗口长度（分钟），与 release-pending cron 保持一致 */
export const UNDO_CANCEL_WINDOW_MINUTES = 15;

/**
 * 撤销订单取消（Phase 2 软冻结模式专属）
 * - 仅在 cancelledAt + 15min 内允许
 * - 仅当 OrderStatusLog.metadata.mode === "soft_freeze" 才能撤销（硬释放模式无法回滚）
 * - 反向操作：清除 pendingReleaseAt + 恢复 Order.status + Payment.status=0
 * - 写一条新审计记录 reasonCode="undo"
 */
export async function undoCancelOrder(
  id: string,
  ctx: { operatorId: string },
) {
  const order = await prisma.order.findUnique({ where: { id } });
  if (!order) throw new Error("订单不存在");
  if (order.status !== 30) throw new Error("订单未处于已取消状态");
  if (!order.cancelledAt) throw new Error("订单缺少取消时间戳，无法撤销");

  const elapsedMs = Date.now() - order.cancelledAt.getTime();
  if (elapsedMs > UNDO_CANCEL_WINDOW_MINUTES * 60 * 1000) {
    throw new Error(`已过撤销窗口（${UNDO_CANCEL_WINDOW_MINUTES} 分钟），无法恢复`);
  }

  // 取最近一条 toStatus=30 的审计记录
  const lastLog = await prisma.orderStatusLog.findFirst({
    where: { orderId: id, toStatus: 30 },
    orderBy: { createdAt: "desc" },
  });
  if (!lastLog) throw new Error("找不到取消审计记录");
  const md = lastLog.metadata as { mode?: string } | null;
  if (md?.mode !== "soft_freeze") {
    throw new Error("该订单使用硬释放模式取消，无法撤销（请重新创建订单）");
  }

  return prisma.$transaction(async (tx) => {
    // 1) 清除冻结标记（恢复优惠券/优惠码/定金的可用性）
    await tx.coupon.updateMany({
      where: { orderId: id, pendingReleaseAt: { not: null } },
      data: { pendingReleaseAt: null },
    });
    await tx.promotionCode.updateMany({
      where: { orderId: id, pendingReleaseAt: { not: null } },
      data: { pendingReleaseAt: null },
    });
    await tx.deposit.updateMany({
      where: { appliedOrderId: id, pendingReleaseAt: { not: null } },
      data: { pendingReleaseAt: null },
    });
    // 2) Payment 恢复 status=0（重新可支付）
    await tx.payment.updateMany({
      where: { orderId: id, status: 30, pendingReleaseAt: { not: null } },
      data: { status: 0, pendingReleaseAt: null },
    });
    // 3) 恢复订单状态
    const restored = await tx.order.update({
      where: { id },
      data: {
        status: lastLog.fromStatus,
        cancelledAt: null,
        cancelReasonCode: null,
        cancelReason: null,
        cancelledById: null,
      },
    });
    // 4) 写新审计：toStatus = fromStatus（即恢复目标状态），reasonCode="undo"
    await tx.orderStatusLog.create({
      data: {
        orderId: id,
        fromStatus: 30,
        toStatus: lastLog.fromStatus,
        reasonCode: "undo",
        reason: "撤销取消",
        operatorId: ctx.operatorId,
        metadata: { restoredFromLogId: lastLog.id },
      },
    });
    // 5) 通知（Outbox）：撤销也是一种值得通知的事件
    await tx.outboxEvent.create({
      data: {
        topic: "order.cancel.undone",
        payload: {
          orderId: id,
          orderNo: order.no,
          restoredToStatus: lastLog.fromStatus,
          operatorId: ctx.operatorId,
          occurredAt: new Date().toISOString(),
        },
      },
    });
    return restored;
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
