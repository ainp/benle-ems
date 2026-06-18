import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
import type {
  CreateRefundInput,
  RefundQueryInput,
  ClassHourRefundCalcInput,
  ClassHourRefundExecuteInput,
} from "@/schemas/finance";
import { z } from "zod";
import type { periodRefundRequestSchema } from "@/schemas/finance";
import * as Balance from "./class-hour-balance.service";
import { recycleUnconsumedClassHours } from "./class-hour-generator";
import { seasonToAccountType } from "@/lib/account-type";
import { detachStudentFromClassIfNoActivePeriod } from "@/lib/class-student-helpers";
import { upsertRefundDoc, fireSearchSync, fireRefundSync as fireRefund } from "./search.service";
import { resolveRefundOrgIdInTx } from "@/lib/prisma-org-extension";
import { withOrgScope, type OrgScopeInput } from "@/lib/org-scope";
import { reverseInterEntitySettlement } from "@/lib/inter-entity-settlement";
type PeriodRefundInput = z.infer<typeof periodRefundRequestSchema>;

/**
 * Refund 组合 org 过滤片段（M2.5 批 3）：
 * Refund.organizationId 直列优先；兼容历史 null 数据由 nested payment.order/student.campus 兜底。
 * 用于 query/findFirst 入口守卫。
 */
function refundScopeWhere(orgScope: OrgScopeInput): Record<string, unknown> {
  if (orgScope.orgScopeAll) return {};
  const orgIds = orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"];
  return {
    OR: [
      { organizationId: { in: orgIds } },
      { campus: { organizationId: { in: orgIds } } },
      { payment: { OR: [
        { organizationId: { in: orgIds } },
        { order: { organizationId: { in: orgIds } } },
      ] } },
    ],
  };
}

/** Order/OrderItem 入口守卫片段：通过 order.organizationId 直列 */
function orderScopeWhere(orgScope: OrgScopeInput): Record<string, unknown> {
  if (orgScope.orgScopeAll) return {};
  const orgIds = orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"];
  return { organizationId: { in: orgIds } };
}

// ========== 编号生成 ==========

export function generateRefundNo(): string {
  const d = new Date();
  const date = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("");
  return `R${date}${String(Math.floor(Math.random() * 999999)).padStart(6, "0")}`;
}

// ========== 退款 ==========

/** 创建退款申请（入口加 payment org 守卫） */
export async function createRefund(input: CreateRefundInput, orgScope: OrgScopeInput) {
  const payment = await prisma.payment.findFirst({
    where: {
      id: input.paymentId,
      ...(orgScope.orgScopeAll ? {} : {
        OR: [
          { organizationId: { in: orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"] } },
          { order: { organizationId: { in: orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"] } } },
          { deposit: { campus: { organizationId: { in: orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"] } } } },
        ],
      }),
    },
  });
  if (!payment) throw new Error("支付单不存在");
  if (payment.status !== 10) throw new Error("仅已支付的订单可以退款");

  // 检查退款总额不超过支付金额
  const refunded = await prisma.refund.aggregate({
    where: { paymentId: input.paymentId, status: { in: [0, 10] } },
    _sum: { refundPrice: true },
  });
  const totalRefunded = (refunded._sum.refundPrice || 0) + input.refundPrice;
  if (totalRefunded > payment.price) throw new Error("退款总额不能超过支付金额");

  const created = await prisma.refund.create({
    data: {
      no: generateRefundNo(),
      paymentId: input.paymentId,
      refundPrice: input.refundPrice,
      reason: input.reason,
      status: 0,
    },
  });
  fireSearchSync(`upsertRefundDoc(create)`, upsertRefundDoc(created.id));
  return created;
}

/** 查询退款列表 */
export async function queryRefunds(input: RefundQueryInput, orgScope: OrgScopeInput) {
  const { paymentId, status, campusId, page, pageSize } = input;
  const skip = (page - 1) * pageSize;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const where: Record<string, any> = {};
  if (paymentId) where.paymentId = paymentId;
  if (status !== undefined) where.status = status;
  // 通过 payment → order → campusId 过滤
  if (campusId) where.payment = { order: { campusId } };
  // M2.5 批 3：org scope 过滤（Refund.organizationId 直列 + 兼容历史 null）
  if (!orgScope.orgScopeAll) {
    const orgIds = orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"];
    where.AND = [
      ...(where.AND ?? []),
      {
        OR: [
          { organizationId: { in: orgIds } },
          { campus: { organizationId: { in: orgIds } } },
          { payment: { OR: [
            { organizationId: { in: orgIds } },
            { order: { organizationId: { in: orgIds } } },
          ] } },
        ],
      },
    ];
  }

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

// ========== 按课时退款（FIFO createdAt asc，教材不退） ==========

/**
 * 预览按课时退款（只读）
 * 按 FIFO 计算跨多条 ClassHour 的退款计划和总金额
 */
export async function previewClassHourRefund(
  input: ClassHourRefundCalcInput,
  orgScope: OrgScopeInput,
) {
  // 入口守卫：先校验 student 所在 campus 在 ctx 可见 org 范围
  if (!orgScope.orgScopeAll) {
    const orgIds = orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"];
    const student = await prisma.student.findFirst({
      where: { id: input.studentId, campus: { organizationId: { in: orgIds } } },
      select: { id: true },
    });
    if (!student) throw new Error("学生不存在");
  }
  const quote = await Balance.calculateRefund(prisma, input.studentId, input.courseId, input.refundPeriods);

  // 附带 ClassHour 详情供 UI 显示
  const details = await Promise.all(
    quote.plan.map(async (item) => {
      const ch = await prisma.classHour.findUnique({
        where: { id: item.classHourId },
        include: {
          order: { select: { id: true, no: true, createdAt: true } },
          course: { select: { id: true, name: true } },
        },
      });
      return {
        ...item,
        orderNo: ch?.order?.no ?? null,
        orderCreatedAt: ch?.order?.createdAt ?? ch?.createdAt ?? null,
        courseName: ch?.course?.name ?? null,
      };
    }),
  );

  return { refundAmount: quote.refundAmount, refundPeriods: quote.refundPeriods, plan: details };
}

/**
 * 创建按课时退款申请（状态：待审批）
 * - 不扣 ClassHour、不写 Ledger，仅写 Refund 记录
 * - 保存 FIFO plan 快照，审批通过时按快照执行（避免中间新排课考勤污染）
 */
export async function createClassHourRefundRequest(
  input: ClassHourRefundExecuteInput,
  ctx: { userId?: string; orgScope: OrgScopeInput },
) {
  const operatorId = ctx.userId;
  const orgScope = ctx.orgScope;
  const refund = await runScopedTx(async (tx) => {
    // 入口守卫：student 所在 campus 必须在 ctx 可见 org 范围
    if (!orgScope.orgScopeAll) {
      const orgIds = orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"];
      const student = await tx.student.findFirst({
        where: { id: input.studentId, campus: { organizationId: { in: orgIds } } },
        select: { id: true },
      });
      if (!student) throw new Error("学生不存在");
      // 若指定 paymentId，需要在同一 org 范围
      if (input.paymentId) {
        const p = await tx.payment.findFirst({
          where: {
            id: input.paymentId,
            OR: [
              { organizationId: { in: orgIds } },
              { order: { organizationId: { in: orgIds } } },
            ],
          },
          select: { id: true },
        });
        if (!p) throw new Error("支付单不存在");
      }
    }
    const quote = await Balance.calculateRefund(tx, input.studentId, input.courseId, input.refundPeriods);

    // 若关联 paymentId：校验退款总额不超过支付金额（含待审批）
    if (input.paymentId) {
      const payment = await tx.payment.findUnique({ where: { id: input.paymentId } });
      if (!payment) throw new Error("支付单不存在");
      if (payment.status !== 10) throw new Error("仅已支付的订单可以退款");

      const refunded = await tx.refund.aggregate({
        where: { paymentId: input.paymentId, approvalStatus: { in: [0, 1] } },
        _sum: { refundPrice: true },
      });
      const totalRefunded = (refunded._sum.refundPrice || 0) + quote.refundAmount;
      if (totalRefunded > payment.price) throw new Error("退款总额不能超过支付金额");
    }

    // 读学生的 campusId 用于列表筛选
    const student = await tx.student.findUnique({
      where: { id: input.studentId },
      select: { campusId: true },
    });

    const organizationId = await resolveRefundOrgIdInTx(tx, {
      campusId: student?.campusId,
      paymentId: input.paymentId,
    });
    return tx.refund.create({
      data: {
        no: generateRefundNo(),
        refundType: 1,
        paymentId: input.paymentId,
        studentId: input.studentId,
        courseId: input.courseId,
        campusId: student?.campusId,
        organizationId,
        refundPeriods: input.refundPeriods,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        plan: quote.plan as any,
        refundPrice: quote.refundAmount,
        reason: input.reason,
        approvalStatus: 0,
        operatorId,
        status: 0,
      },
    });
  });
  fireRefund("class-hour-create", refund.id);
  return refund;
}

/**
 * 审批通过：按冻结的 plan 执行扣减 + 写 REFUND Ledger
 * 仅记账（status 保持 0=未打款），后续迭代接入线上退款时置为 10
 */
export async function approveClassHourRefund(
  refundId: string,
  approverId: string,
  comment: string | undefined,
  orgScope: OrgScopeInput,
) {
  const result = await runScopedTx(async (tx) => {
    const refund = await tx.refund.findFirst({
      where: { id: refundId, ...refundScopeWhere(orgScope) },
    });
    if (!refund) throw new Error("退款记录不存在");
    if (refund.refundType !== 1) throw new Error("仅课时退款可通过此接口审批");
    if (refund.approvalStatus !== 0) throw new Error("仅待审批状态可操作");
    if (!refund.plan) throw new Error("退款 plan 数据缺失");

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const plan = refund.plan as any as Balance.RefundPlanItem[];

    const result = await Balance.executeRefund(tx, plan, {
      sourceType: "refund",
      sourceId: refund.id,
      description: refund.reason ?? `按课时退款 ${refund.refundPeriods} 节`,
      operatorId: approverId,
    });

    await tx.refund.update({
      where: { id: refundId },
      data: {
        approvalStatus: 1,
        approverId,
        approvedAt: new Date(),
        approveComment: comment,
      },
    });

    return {
      refundId,
      refundPeriods: result.totalPeriods,
      refundAmount: result.totalAmount,
    };
  });
  fireRefund("class-hour-approve", result.refundId);
  return result;
}

/**
 * 审批通过「审批拒退」退款工单 (refundType=5)
 *
 * 触发条件：Order.status=5 + approvalStatus=3 + Payment.status=10 + 全部 ClassHour 未消耗
 * 副作用：
 *   - Payment.status: 10→20（已退款；reviewStatus 保持 3）
 *   - Order.status: 5→30（已取消）+ cancelReasonCode="approval_rejected_refunded"
 *   - ClassHour 全回收（删 + Ledger 清理）
 *   - 释放优惠券/线索/定金（与 cancelOrder Phase 1 硬释放路径一致）
 *   - Refund.approvalStatus: 0→1 + status: 0→10
 *   - 写 OrderStatusLog + Outbox order.cancelled
 *
 * 实际渠道方退款（微信/支付宝原路退）由财务到商户后台手工操作，系统仅记账。
 */
export async function approveApprovalRejectedRefund(
  refundId: string,
  approverId: string,
  comment: string | undefined,
  orgScope: OrgScopeInput,
) {
  const result = await runScopedTx(async (tx) => {
    const refund = await tx.refund.findFirst({
      where: { id: refundId, ...refundScopeWhere(orgScope) },
      include: {
        payment: {
          select: { id: true, status: true, orderId: true, price: true, payMethod: true },
        },
      },
    });
    if (!refund) throw new Error("退款记录不存在");
    if (refund.refundType !== 5) throw new Error("仅「审批拒退」(refundType=5) 可通过此接口审批");
    if (refund.approvalStatus !== 0) throw new Error("仅待审批状态可操作");
    if (!refund.payment) throw new Error("退款关联的支付单不存在");
    if (!refund.payment.orderId) throw new Error("退款关联的订单不存在");

    const orderId = refund.payment.orderId;
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: {
        student: { select: { name: true } },
        items: { select: { courseName: true }, take: 1 },
      },
    });
    if (!order) throw new Error("订单不存在");
    if (order.status !== 5) {
      throw new Error(`订单状态不是「已支付待对账」(当前 ${order.status})，不允许执行审批拒退`);
    }
    if (order.approvalStatus !== 3) {
      throw new Error("订单审批状态不是「已拒绝」，不允许走审批拒退流程");
    }
    if (refund.payment.status !== 10) {
      throw new Error("支付单未在「已收款」状态，无法退款");
    }

    const now = new Date();

    // 副作用快照（用于审计 metadata）
    const couponsToRelease = await tx.coupon.findMany({
      where: { orderId },
      select: { id: true, discountPrice: true },
    });
    const promotionCodesToRelease = await tx.promotionCode.findMany({
      where: { orderId },
      select: { id: true, discountPrice: true },
    });
    const depositsToRelease = await tx.deposit.findMany({
      where: { appliedOrderId: orderId, status: 2 },
      select: { id: true, amount: true },
    });

    // 释放副作用（硬释放）
    await tx.coupon.updateMany({
      where: { orderId },
      data: { status: 1, orderId: null, dealTime: null },
    });
    await tx.promotionCode.updateMany({
      where: { orderId },
      data: { status: 1, orderId: null, studentId: null, dealTime: null },
    });
    await tx.deposit.updateMany({
      where: { appliedOrderId: orderId, status: 2 },
      data: { status: 1, appliedOrderId: null, appliedAt: null },
    });

    // ClassHour 回收（含未消耗守卫）
    const { recycled: recycledCount, ids: recyclableClassHourIds } =
      await recycleUnconsumedClassHours(tx, orderId, "审批拒退；请先按课时退款冲销后再处理");

    // Payment 10→20（已退款；reviewStatus=3 保持）
    await tx.payment.update({
      where: { id: refund.payment.id },
      data: { status: 20 },
    });
    await reverseInterEntitySettlement(tx, refund.payment.id, refundId, refund.refundPrice); // P2-B 冲销代收

    // Order 5→30 + 取消审计
    await tx.order.update({
      where: { id: orderId },
      data: {
        status: 30,
        cancelledAt: now,
        cancelReasonCode: "approval_rejected_refunded",
        cancelReason: `审批被拒+渠道方原路退款（${refund.payment.payMethod ?? "unknown"}）`,
        cancelledById: approverId,
      },
    });

    // Refund 0→1（已通过）+ status 0→10（已打款记账）
    await tx.refund.update({
      where: { id: refundId },
      data: {
        approvalStatus: 1,
        approverId,
        approvedAt: now,
        approveComment: comment,
        status: 10,
        successTime: now,
      },
    });

    const releasedCouponAmount = couponsToRelease.reduce(
      (s, c) => s + (c.discountPrice ?? 0),
      0,
    );
    const releasedPromotionCodeAmount = promotionCodesToRelease.reduce(
      (s, p) => s + (p.discountPrice ?? 0),
      0,
    );
    const releasedDepositAmount = depositsToRelease.reduce((s, d) => s + d.amount, 0);

    await tx.orderStatusLog.create({
      data: {
        orderId,
        fromStatus: 5,
        toStatus: 30,
        reasonCode: "approval_rejected_refunded",
        reason: `审批被拒退款审批通过（财务）${comment ? `：${comment}` : ""}`,
        operatorId: approverId,
        metadata: {
          refundId: refund.id,
          paymentId: refund.payment.id,
          payMethod: refund.payment.payMethod,
          refundPrice: refund.refundPrice,
          releasedCouponIds: couponsToRelease.map((c) => c.id),
          releasedPromotionCodeIds: promotionCodesToRelease.map((p) => p.id),
          releasedDepositIds: depositsToRelease.map((d) => d.id),
          releasedCouponAmount,
          releasedPromotionCodeAmount,
          releasedDepositAmount,
          recycledClassHourIds: recyclableClassHourIds,
          recycledClassHourCount: recycledCount,
        },
      },
    });

    await tx.outboxEvent.create({
      data: {
        topic: "order.cancelled",
        payload: {
          orderId,
          orderNo: order.no,
          studentId: order.studentId,
          studentName: order.student.name,
          firstCourseName: order.items[0]?.courseName ?? "课程",
          payPrice: order.payPrice,
          campusId: order.campusId,
          leadId: order.leadId,
          fromStatus: 5,
          cancelledById: approverId,
          reasonCode: "approval_rejected_refunded",
          reason: `审批被拒退款审批通过`,
          recycledClassHourCount: recycledCount,
          occurredAt: now.toISOString(),
        },
      },
    });

    return {
      refundId,
      orderId,
      refundPrice: refund.refundPrice,
      recycledClassHourCount: recycledCount,
    };
  });
  fireRefund("approval-rejected-approve", result.refundId);
  return result;
}

/**
 * 审批通过「对账金额不符退款」工单 (refundType=6)
 *
 * 触发条件：Refund.refundType=6 + approvalStatus=0；关联订单 status=5
 *   + Payment.status ∈ {5(offline 待对账), 10(wechat/alipay 已收款)} + 全部 ClassHour 未消耗
 * 副作用（与 approveApprovalRejectedRefund 一致，但触发场景不同）：
 *   - Payment.status: → 20（已退款；offline 从 5、wechat/alipay 从 10；reviewStatus 在 createReconcileMismatchRefund 时已 3→2）
 *   - Order.status: 5→30 + cancelReasonCode="reconcile_mismatch_refunded"
 *   - ClassHour 全回收 + Coupon/PromotionCode/Deposit 硬释放
 *   - Refund.approvalStatus: 0→1 + status 0→10
 *   - 写 OrderStatusLog + Outbox order.cancelled
 *
 * 实际渠道方退款（微信/支付宝原路退、offline 现金/转账退）由财务手工操作，系统仅记账。
 * 销售如需重启交易：让客户重新下单。
 */
export async function approveReconcileMismatchRefund(
  refundId: string,
  approverId: string,
  comment: string | undefined,
  orgScope: OrgScopeInput,
) {
  const result = await runScopedTx(async (tx) => {
    const refund = await tx.refund.findFirst({
      where: { id: refundId, ...refundScopeWhere(orgScope) },
      include: {
        payment: {
          select: { id: true, status: true, orderId: true, price: true, payMethod: true },
        },
      },
    });
    if (!refund) throw new Error("退款记录不存在");
    if (refund.refundType !== 6) throw new Error("仅「对账金额不符退款」(refundType=6) 可通过此接口审批");
    if (refund.approvalStatus !== 0) throw new Error("仅待审批状态可操作");
    if (!refund.payment) throw new Error("退款关联的支付单不存在");
    if (!refund.payment.orderId) throw new Error("退款关联的订单不存在");

    const orderId = refund.payment.orderId;
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: {
        student: { select: { name: true } },
        items: { select: { courseName: true }, take: 1 },
      },
    });
    if (!order) throw new Error("订单不存在");
    if (order.status !== 5) {
      throw new Error(`订单状态不是「已支付待对账」(当前 ${order.status})，不允许执行金额不符退款`);
    }
    const isOffline = refund.payment.payMethod === "offline";
    const expectedPaymentStatus = isOffline ? 5 : 10;
    if (refund.payment.status !== expectedPaymentStatus) {
      throw new Error(
        `支付单状态异常（当前 ${refund.payment.status}，期望 ${expectedPaymentStatus}），无法退款`,
      );
    }

    const now = new Date();

    // 副作用快照
    const couponsToRelease = await tx.coupon.findMany({
      where: { orderId },
      select: { id: true, discountPrice: true },
    });
    const promotionCodesToRelease = await tx.promotionCode.findMany({
      where: { orderId },
      select: { id: true, discountPrice: true },
    });
    const depositsToRelease = await tx.deposit.findMany({
      where: { appliedOrderId: orderId, status: 2 },
      select: { id: true, amount: true },
    });

    // 释放副作用（硬释放）
    await tx.coupon.updateMany({
      where: { orderId },
      data: { status: 1, orderId: null, dealTime: null },
    });
    await tx.promotionCode.updateMany({
      where: { orderId },
      data: { status: 1, orderId: null, studentId: null, dealTime: null },
    });
    await tx.deposit.updateMany({
      where: { appliedOrderId: orderId, status: 2 },
      data: { status: 1, appliedOrderId: null, appliedAt: null },
    });

    // ClassHour 回收（含未消耗守卫）
    const { recycled: recycledCount, ids: recyclableClassHourIds } =
      await recycleUnconsumedClassHours(tx, orderId, "金额不符退款");

    // Payment 10→20（已退款）
    await tx.payment.update({
      where: { id: refund.payment.id },
      data: { status: 20 },
    });
    await reverseInterEntitySettlement(tx, refund.payment.id, refundId, refund.refundPrice); // P2-B 冲销代收

    // Order 5→30
    await tx.order.update({
      where: { id: orderId },
      data: {
        status: 30,
        cancelledAt: now,
        cancelReasonCode: "reconcile_mismatch_refunded",
        cancelReason: `对账金额不符退款审批通过（${refund.payment.payMethod ?? "unknown"}）`,
        cancelledById: approverId,
      },
    });

    // Refund 0→1
    await tx.refund.update({
      where: { id: refundId },
      data: {
        approvalStatus: 1,
        approverId,
        approvedAt: now,
        approveComment: comment,
        status: 10,
        successTime: now,
      },
    });

    const releasedCouponAmount = couponsToRelease.reduce((s, c) => s + (c.discountPrice ?? 0), 0);
    const releasedPromotionCodeAmount = promotionCodesToRelease.reduce((s, p) => s + (p.discountPrice ?? 0), 0);
    const releasedDepositAmount = depositsToRelease.reduce((s, d) => s + d.amount, 0);

    await tx.orderStatusLog.create({
      data: {
        orderId,
        fromStatus: 5,
        toStatus: 30,
        reasonCode: "reconcile_mismatch_refunded",
        reason: `对账金额不符退款审批通过（财务）${comment ? `：${comment}` : ""}`,
        operatorId: approverId,
        metadata: {
          refundId: refund.id,
          paymentId: refund.payment.id,
          payMethod: refund.payment.payMethod,
          refundPrice: refund.refundPrice,
          releasedCouponIds: couponsToRelease.map((c) => c.id),
          releasedPromotionCodeIds: promotionCodesToRelease.map((p) => p.id),
          releasedDepositIds: depositsToRelease.map((d) => d.id),
          releasedCouponAmount,
          releasedPromotionCodeAmount,
          releasedDepositAmount,
          recycledClassHourIds: recyclableClassHourIds,
          recycledClassHourCount: recycledCount,
        },
      },
    });

    await tx.outboxEvent.create({
      data: {
        topic: "order.cancelled",
        payload: {
          orderId,
          orderNo: order.no,
          studentId: order.studentId,
          studentName: order.student.name,
          firstCourseName: order.items[0]?.courseName ?? "课程",
          payPrice: order.payPrice,
          campusId: order.campusId,
          leadId: order.leadId,
          fromStatus: 5,
          cancelledById: approverId,
          reasonCode: "reconcile_mismatch_refunded",
          reason: `对账金额不符退款审批通过`,
          recycledClassHourCount: recycledCount,
          occurredAt: now.toISOString(),
        },
      },
    });

    return {
      refundId,
      orderId,
      refundPrice: refund.refundPrice,
      recycledClassHourCount: recycledCount,
    };
  });
  fireRefund("reconcile-mismatch-approve", result.refundId);
  return result;
}

/** 审批拒绝：仅更新状态，不动 ClassHour（入口加 org 守卫 + updateMany 原子化） */
export async function rejectClassHourRefund(
  refundId: string,
  approverId: string,
  comment: string | undefined,
  orgScope: OrgScopeInput,
) {
  const refund = await prisma.refund.findFirst({
    where: { id: refundId, ...refundScopeWhere(orgScope) },
  });
  if (!refund) throw new Error("退款记录不存在");
  if (refund.approvalStatus !== 0) throw new Error("仅待审批状态可操作");

  const result = await prisma.refund.updateMany({
    where: { id: refundId, approvalStatus: 0, ...refundScopeWhere(orgScope) },
    data: {
      approvalStatus: 2,
      approverId,
      approvedAt: new Date(),
      approveComment: comment,
    },
  });
  if (result.count === 0) throw new Error("退款状态已变更，请刷新后重试");
  fireRefund("class-hour-reject", refundId);
  return prisma.refund.findUnique({ where: { id: refundId } });
}

/** 查询课时退款列表（带审批状态筛选） */
export async function queryClassHourRefunds(
  params: {
    campusId?: string;
    studentId?: string;
    approvalStatus?: number;
    page: number;
    pageSize: number;
  },
  orgScope: OrgScopeInput,
) {
  const { campusId, studentId, approvalStatus, page, pageSize } = params;
  const skip = (page - 1) * pageSize;

  // refundType 1=按课时、2=按期退、3=整单退、5=审批拒退、6=对账金额不符退款 共用财务审批列表
  const where: Record<string, unknown> = { refundType: { in: [1, 2, 3, 5, 6] } };
  if (campusId) where.campusId = campusId;
  if (studentId) where.studentId = studentId;
  if (approvalStatus !== undefined) where.approvalStatus = approvalStatus;
  // M2.5 批 3：org scope（Refund.organizationId 直列 + 兼容历史 null）
  if (!orgScope.orgScopeAll) {
    const orgIds = orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"];
    where.AND = [{
      OR: [
        { organizationId: { in: orgIds } },
        { campus: { organizationId: { in: orgIds } } },
        { payment: { OR: [
          { organizationId: { in: orgIds } },
          { order: { organizationId: { in: orgIds } } },
        ] } },
      ],
    }];
  }

  const [data, total] = await Promise.all([
    prisma.refund.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        student: { select: { id: true, name: true } },
        course: { select: { id: true, name: true } },
        campus: { select: { id: true, name: true } },
        operator: { select: { id: true, nickname: true } },
        approver: { select: { id: true, nickname: true } },
        payment: {
          select: {
            id: true, no: true,
            order: { select: { id: true, no: true } },
          },
        },
      },
    }),
    prisma.refund.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

// ========== 按期退款（Phase 4 批次 3 + Phase 7 拆期 / 谈判金额） ==========

/**
 * 按期退费 plan V2（与整单退 OrderRefundPlan 结构对齐）
 *  - mode='full'：选中的期都是 consumedHours=0，全额退（向后兼容旧行为）
 *  - mode='partial'：含 consumedHours>0 的期，按未消耗比例折算 + 教材按 textbookRevenueRecognized 二值判定
 *                    审批通过时该期 periodHours 缩水到 consumedHours，classId 置 null，自动退原班
 */
export interface PeriodRefundPerPeriod {
  orderItemPeriodId: string;
  orderItemId: string;
  seqNo: number;
  season: string | null;
  seasonYear: number | null;
  periodHours: number;
  consumedHours: number;
  remainsHours: number;
  tuition: number;
  textbookPaid: number;
  textbookRevenueRecognized: boolean;
  theoreticalTuition: number;
  theoreticalTextbook: number;
  theoreticalSubtotal: number;
  classId: string | null;
  /** 该期是否需要拆期处理（true = partial） */
  needsSplit: boolean;
}

export interface PeriodRefundPlan {
  mode: "full" | "partial";
  orderItemId: string;
  perPeriod: PeriodRefundPerPeriod[];
  totalRemainsHours: number;
  theoreticalTotal: number;
  actualTotal: number;
  difference: number;
  differenceReason?: string;
  comment?: string;
}

/** 计算单期理论值：未消耗学费 + 未确认收入教材（口径与 calcOrderRefundPerPeriod 一致） */
export function calcPeriodRefund(
  p: {
    id: string;
    orderItemId: string;
    seqNo: number;
    season: string | null;
    seasonYear: number | null;
    periodHours: number;
    consumedHours: number;
    tuition: number;
    textbookPaid: number;
    textbookRevenueRecognized: boolean;
    classId: string | null;
  },
): PeriodRefundPerPeriod {
  const remains = Math.max(0, p.periodHours - p.consumedHours);
  const theoreticalTuition = p.periodHours > 0
    ? Math.floor((p.tuition * remains) / p.periodHours)
    : 0;
  const theoreticalTextbook = p.textbookRevenueRecognized ? 0 : p.textbookPaid;
  return {
    orderItemPeriodId: p.id,
    orderItemId: p.orderItemId,
    seqNo: p.seqNo,
    season: p.season,
    seasonYear: p.seasonYear,
    periodHours: p.periodHours,
    consumedHours: p.consumedHours,
    remainsHours: remains,
    tuition: p.tuition,
    textbookPaid: p.textbookPaid,
    textbookRevenueRecognized: p.textbookRevenueRecognized,
    theoreticalTuition,
    theoreticalTextbook,
    theoreticalSubtotal: theoreticalTuition + theoreticalTextbook,
    classId: p.classId,
    needsSplit: p.consumedHours > 0,
  };
}

/** 预览按期退费（只读）— 返回 V2 plan 结构（含理论值 + 拆期标识） */
export async function previewPeriodRefund(
  input: { orderItemId: string; seqNos: number[] },
  orgScope: OrgScopeInput,
) {
  // 深度防御：仅 Order.status=10（已对账）允许退款 + 入口 org 守卫（order.organizationId）
  const orderItem = await prisma.orderItem.findFirst({
    where: {
      id: input.orderItemId,
      ...(orgScope.orgScopeAll
        ? {}
        : { order: orderScopeWhere(orgScope) }),
    },
    select: { order: { select: { status: true } } },
  });
  if (!orderItem) throw new Error("订单项不存在");
  if (orderItem.order.status === 40) {
    throw new Error("订单已退费完成，无需再退");
  }
  if (orderItem.order.status !== 10) {
    throw new Error("订单凭证待对账，请联系财务先完成对账（或作废凭证后取消订单）");
  }

  const periods = await prisma.orderItemPeriod.findMany({
    where: { orderItemId: input.orderItemId, seqNo: { in: input.seqNos } },
    orderBy: { seqNo: "asc" },
  });
  if (periods.length !== input.seqNos.length) {
    throw new Error("部分期不存在");
  }
  for (const p of periods) {
    if (p.refundedAt) throw new Error(`第 ${p.seqNo} 期已退费`);
  }

  const perPeriod = periods.map((p) => calcPeriodRefund({
    id: p.id, orderItemId: p.orderItemId, seqNo: p.seqNo,
    season: p.season, seasonYear: p.seasonYear,
    periodHours: p.periodHours, consumedHours: p.consumedHours,
    tuition: p.tuition, textbookPaid: p.textbookPaid,
    textbookRevenueRecognized: p.textbookRevenueRecognized,
    classId: p.classId,
  }));

  const theoreticalTotal = perPeriod.reduce((s, p) => s + p.theoreticalSubtotal, 0);
  const totalRemainsHours = perPeriod.reduce((s, p) => s + p.remainsHours, 0);
  const hasPartial = perPeriod.some((p) => p.needsSplit);

  return {
    orderItemId: input.orderItemId,
    perPeriod,
    theoreticalTotal,
    totalRemainsHours,
    mode: hasPartial ? "partial" as const : "full" as const,
  };
}

/**
 * 创建按期退费申请（事务）— 生成 Refund(refundType=2) V2 plan
 * - 支持 consumedHours>0 的拆期退费（mode='partial'）
 * - 接 actualAmount + differenceReason，与整单退一致的谈判机制
 * - actualAmount > theoreticalTotal 仅 super_admin/campus_admin 可提交
 */
export async function createPeriodRefundRequest(
  input: PeriodRefundInput,
  ctx: { userId: string; isSuperAdmin: boolean; roles: string[]; orgScope: OrgScopeInput },
) {
  const refund = await runScopedTx(async (tx) => {
    // 守卫：仅 Order.status=10 允许（与整单退费一致；防 UI 绕过）+ 入口 org 守卫
    const guardItem = await tx.orderItem.findFirst({
      where: {
        id: input.orderItemId,
        ...(ctx.orgScope.orgScopeAll
          ? {}
          : { order: orderScopeWhere(ctx.orgScope) }),
      },
      select: { order: { select: { status: true } } },
    });
    if (!guardItem) throw new Error("订单项不存在");
    if (guardItem.order.status === 40) {
      throw new Error("订单已退费完成，无需再退");
    }
    if (guardItem.order.status !== 10) {
      throw new Error("订单凭证待对账，请联系财务先完成对账（或作废凭证后取消订单）");
    }

    // 查 periods + 校验
    const periods = await tx.orderItemPeriod.findMany({
      where: { orderItemId: input.orderItemId, seqNo: { in: input.seqNos } },
      orderBy: { seqNo: "asc" },
    });
    if (periods.length !== input.seqNos.length) throw new Error("部分期不存在");
    for (const p of periods) {
      if (p.refundedAt) throw new Error(`第 ${p.seqNo} 期已退费`);
    }

    // 幂等守卫：检查目标期是否已有 pending 的 refundType=2 工单（防 UI 重复提交）
    const pendingPeriodIds = new Set(periods.map((p) => p.id));
    const pendingRefunds = await tx.refund.findMany({
      where: {
        refundType: 2,
        approvalStatus: 0,
        studentId: { not: null },
      },
      select: { plan: true, no: true },
    });
    for (const r of pendingRefunds) {
      // 同时兼容 V1（plan 是数组）和 V2（plan 是 { perPeriod: [...] }）
      const planRaw = r.plan as unknown;
      const planArray: Array<{ orderItemPeriodId: string; seqNo: number }> | null =
        Array.isArray(planRaw)
          ? (planRaw as Array<{ orderItemPeriodId: string; seqNo: number }>)
          : (planRaw as { perPeriod?: Array<{ orderItemPeriodId: string; seqNo: number }> } | null)?.perPeriod ?? null;
      if (!planArray) continue;
      const hit = planArray.find((p) => pendingPeriodIds.has(p.orderItemPeriodId));
      if (hit) {
        throw new Error(`第 ${hit.seqNo} 期已有待审批的退费申请（${r.no}），请等待财务审批后再操作`);
      }
    }

    // 从 OrderItem → Order 拿 campus / student / payment
    const orderItem = await tx.orderItem.findUnique({
      where: { id: input.orderItemId },
      select: {
        courseId: true,
        order: {
          select: {
            id: true,
            campusId: true, studentId: true,
            payment: { select: { id: true } },
          },
        },
      },
    });
    if (!orderItem) throw new Error("订单项不存在");

    // 计算 V2 plan：每期理论值（已消耗按未消耗比例折算）
    const perPeriod = periods.map((p) => calcPeriodRefund({
      id: p.id, orderItemId: p.orderItemId, seqNo: p.seqNo,
      season: p.season, seasonYear: p.seasonYear,
      periodHours: p.periodHours, consumedHours: p.consumedHours,
      tuition: p.tuition, textbookPaid: p.textbookPaid,
      textbookRevenueRecognized: p.textbookRevenueRecognized,
      classId: p.classId,
    }));
    const theoreticalTotal = perPeriod.reduce((s, p) => s + p.theoreticalSubtotal, 0);
    const totalRemainsHours = perPeriod.reduce((s, p) => s + p.remainsHours, 0);
    const hasPartial = perPeriod.some((p) => p.needsSplit);

    // 校验金额（与 createOrderRefundRequest 同口径）
    if (!Number.isInteger(input.actualAmount) || input.actualAmount < 0) {
      throw new Error("退款金额必须是非负整数（分）");
    }
    const diff = input.actualAmount - theoreticalTotal;
    if (diff !== 0) {
      if (!input.differenceReason || input.differenceReason.trim().length < 10) {
        throw new Error("实际金额与理论值不一致时，必须填写差额说明（至少 10 字）");
      }
    }
    if (diff > 0) {
      const isHighPriv = ctx.isSuperAdmin || ctx.roles.includes("campus_admin");
      if (!isHighPriv) throw new Error("仅超管/校区管理员可提交超过理论值的退款");
      if (input.confirmText !== "OVER") {
        throw new Error("超过理论值的退款必须输入 OVER 确认");
      }
    }

    const plan: PeriodRefundPlan = {
      mode: hasPartial ? "partial" : "full",
      orderItemId: input.orderItemId,
      perPeriod,
      totalRemainsHours,
      theoreticalTotal,
      actualTotal: input.actualAmount,
      difference: diff,
      differenceReason: input.differenceReason,
      comment: input.comment ?? input.reason,
    };

    const organizationId = await resolveRefundOrgIdInTx(tx, {
      campusId: orderItem.order.campusId,
      paymentId: orderItem.order.payment?.id ?? null,
      orderId: orderItem.order.id,
    });
    return tx.refund.create({
      data: {
        no: generateRefundNo(),
        refundType: 2,
        paymentId: orderItem.order.payment?.id ?? null,
        studentId: orderItem.order.studentId,
        courseId: orderItem.courseId,
        campusId: orderItem.order.campusId,
        organizationId,
        refundPeriods: totalRemainsHours,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        plan: plan as any,
        refundPrice: input.actualAmount,
        reason: input.comment ?? input.reason ?? `按期退费 ¥${(input.actualAmount / 100).toFixed(2)}`,
        approvalStatus: 0,
        operatorId: ctx.userId,
        status: 0,
      },
    });
  });
  fireRefund("period-create", refund.id);
  return refund;
}

/**
 * 审批通过按期退费（事务）— 兼容 V1 / V2 plan
 *  - V1（旧）：plan 是数组 [{orderItemPeriodId, seqNo, periodHours, tuition, textbookPaid, amount}]
 *  - V2（新）：plan 是对象 { mode, perPeriod, theoreticalTotal, actualTotal, ... }
 *
 * 副作用：
 *  - mode=full：OrderItemPeriod 直接标 refundedAt，ClassHour 减整期 hours/tuition
 *  - mode=partial：OrderItemPeriod periodHours 缩水到 consumedHours + tuition 缩水 + classId 置 null + 标 refundedAt；
 *                  ClassHour 仅减 remains 部分（已消耗的课时已花掉）
 *  - 退班：调用 detachStudentFromClassIfNoActivePeriod（只要该期 classId 非空）
 *  - 全期退完 → Order.status 10→40
 */
export async function approvePeriodRefund(
  refundId: string,
  approverId: string,
  comment: string | undefined,
  orgScope: OrgScopeInput,
) {
  const result = await runScopedTx(async (tx) => {
    // 入口 org 守卫：refund findFirst + refundScopeWhere（兼容历史 null org 数据）
    const refund = await tx.refund.findFirst({
      where: { id: refundId, ...refundScopeWhere(orgScope) },
    });
    if (!refund) throw new Error("退款记录不存在");
    if (refund.refundType !== 2) throw new Error("仅按期退费可走此接口");
    if (refund.approvalStatus !== 0) throw new Error("仅待审批状态可操作");
    if (!refund.plan) throw new Error("退款 plan 数据缺失");

    // 兼容 V1 / V2 plan 结构
    const planRaw = refund.plan as unknown;
    const isV2 = !Array.isArray(planRaw) && typeof planRaw === "object" && planRaw !== null
      && "perPeriod" in (planRaw as Record<string, unknown>);

    type V1Item = { orderItemPeriodId: string; seqNo: number; periodHours: number; tuition: number; textbookPaid: number; amount: number };
    let normalizedPlan: PeriodRefundPlan;

    if (isV2) {
      normalizedPlan = planRaw as PeriodRefundPlan;
    } else {
      // V1 → 转 V2 视图（视为 mode='full'，actualTotal = sum(amount)）
      const v1 = planRaw as V1Item[];
      const v1ActualTotal = v1.reduce((s, p) => s + p.amount, 0);
      normalizedPlan = {
        mode: "full",
        orderItemId: "", // V1 不带，不影响后续逻辑
        perPeriod: v1.map((p) => ({
          orderItemPeriodId: p.orderItemPeriodId,
          orderItemId: "",
          seqNo: p.seqNo,
          season: null,
          seasonYear: null,
          periodHours: p.periodHours,
          consumedHours: 0,
          remainsHours: p.periodHours,
          tuition: p.tuition,
          textbookPaid: p.textbookPaid,
          textbookRevenueRecognized: false,
          theoreticalTuition: p.tuition,
          theoreticalTextbook: p.textbookPaid,
          theoreticalSubtotal: p.amount,
          classId: null,
          needsSplit: false,
        })),
        totalRemainsHours: v1.reduce((s, p) => s + p.periodHours, 0),
        theoreticalTotal: v1ActualTotal,
        actualTotal: v1ActualTotal,
        difference: 0,
      };
    }

    const plan = normalizedPlan;

    // 第一遍：并发安全校验（refundedAt 未变 + consumedHours 未变）
    const liveStates = new Map<string, { orderItemId: string; season: string | null; consumedHours: number; periodHours: number; tuition: number; textbookPaid: number; classId: string | null; textbookRevenueRecognized: boolean }>();
    for (const p of plan.perPeriod) {
      const cur = await tx.orderItemPeriod.findUnique({
        where: { id: p.orderItemPeriodId },
        select: { orderItemId: true, season: true, consumedHours: true, periodHours: true, tuition: true, textbookPaid: true, refundedAt: true, classId: true, textbookRevenueRecognized: true },
      });
      if (!cur) throw new Error(`期 ${p.seqNo} 不存在`);
      if (cur.refundedAt) throw new Error(`第 ${p.seqNo} 期已退费`);
      if (cur.consumedHours !== p.consumedHours) {
        throw new Error(`第 ${p.seqNo} 期消耗课时已变化（plan ${p.consumedHours} vs current ${cur.consumedHours}），请重新发起退费`);
      }
      liveStates.set(p.orderItemPeriodId, cur);
    }

    // 预判每个 OrderItem 是否现行体系(有 accountType 非空 ClassHour),决定退费扣哪个账户
    const refundOrderItemIds = [...new Set([...liveStates.values()].map((l) => l.orderItemId))];
    const refundItemChs = await tx.classHour.findMany({
      where: { orderItemId: { in: refundOrderItemIds }, deprecated: false },
      select: { orderItemId: true, accountType: true },
    });
    const dualItemSet = new Set(refundItemChs.filter((c) => c.accountType).map((c) => c.orderItemId));

    // 按 (OrderItem, accountType) 归集 ClassHour 净扣减（现行体系正规/假期分别扣对应账户；仅 remains 部分）
    const byAccount = new Map<string, { orderItemId: string; accountType: string | null; hours: number; amount: number }>();
    let totalHours = 0;

    // 第二遍：按 actualTotal 比例分摊到每期 + 写每期更新 + 退班
    for (const p of plan.perPeriod) {
      const live = liveStates.get(p.orderItemPeriodId)!;
      const ratio = plan.theoreticalTotal > 0
        ? p.theoreticalSubtotal / plan.theoreticalTotal
        : (1 / plan.perPeriod.length);
      const periodActualRefund = Math.round(plan.actualTotal * ratio);

      if (p.needsSplit) {
        const originPeriodHours = live.periodHours;
        const newPeriodHours = live.consumedHours;
        const tuitionAfter = originPeriodHours > 0
          ? Math.floor((live.tuition * newPeriodHours) / originPeriodHours)
          : 0;
        const textbookAfter = live.textbookRevenueRecognized ? live.textbookPaid : 0;

        await tx.orderItemPeriod.update({
          where: { id: p.orderItemPeriodId },
          data: {
            originPeriodHours,
            periodHours: newPeriodHours,
            tuition: tuitionAfter,
            textbookPaid: textbookAfter,
            classId: null,
            refundedAt: new Date(),
            refundAmount: periodActualRefund,
            splitFromTransferAt: new Date(),
          },
        });
      } else {
        await tx.orderItemPeriod.update({
          where: { id: p.orderItemPeriodId },
          data: { refundedAt: new Date(), refundAmount: periodActualRefund },
        });
      }

      // 退班：full / partial 模式共用（仅当该期已选班）
      if (live.classId && refund.studentId) {
        await detachStudentFromClassIfNoActivePeriod(tx, live.classId, refund.studentId, p.orderItemPeriodId);
      }

      const accountType = dualItemSet.has(live.orderItemId) ? seasonToAccountType(live.season) : null;
      const key = `${live.orderItemId}|${accountType ?? ""}`;
      const agg = byAccount.get(key) ?? { orderItemId: live.orderItemId, accountType, hours: 0, amount: 0 };
      agg.hours += p.remainsHours;
      agg.amount += periodActualRefund;
      byAccount.set(key, agg);
      totalHours += p.remainsHours;
    }

    // 按 (OrderItem, accountType) 减对应账户 ClassHour 余额（仅减 remains 部分）+ 写 REFUND Ledger
    for (const { orderItemId, accountType, hours, amount } of byAccount.values()) {
      const ch = await tx.classHour.findFirst({
        where: { orderItemId, accountType: accountType ?? null, deprecated: false },
      });
      if (!ch) continue;
      const periodDecrement = Math.min(hours, ch.periodRemains);
      const tuitionDecrement = Math.min(amount, ch.tuitionRemains);
      await tx.classHour.update({
        where: { id: ch.id },
        data: {
          period: { decrement: periodDecrement },
          periodRemains: { decrement: periodDecrement },
          tuition: { decrement: tuitionDecrement },
          tuitionRemains: { decrement: tuitionDecrement },
        },
      });
      await tx.classHourLedger.create({
        data: {
          classHourId: ch.id,
          entryType: "REFUND",
          delta: -periodDecrement,
          balanceAfter: Math.max(0, ch.periodRemains - periodDecrement),
          sourceType: "refund",
          sourceId: refund.id,
          description: `按期退费${plan.mode === "partial" ? "（拆期）" : ""}：${periodDecrement} 课时 ¥${(amount / 100).toFixed(2)}`,
          operatorId: approverId,
        },
      });
    }

    await tx.refund.update({
      where: { id: refundId },
      data: {
        approvalStatus: 1,
        approverId,
        approvedAt: new Date(),
        approveComment: comment,
      },
    });

    if (refund.paymentId) {
      await reverseInterEntitySettlement(tx, refund.paymentId, refundId, refund.refundPrice); // P2-B 冲销代收（按期部分退）
    }

    // 全期退完检测：若该订单所有 OrderItemPeriod.refundedAt 都已设 → Order.status: 10→40
    if (refund.paymentId) {
      const payment = await tx.payment.findUnique({
        where: { id: refund.paymentId },
        select: { orderId: true },
      });
      if (payment?.orderId) {
        const remaining = await tx.orderItemPeriod.count({
          where: {
            orderItem: { orderId: payment.orderId },
            refundedAt: null,
          },
        });
        if (remaining === 0) {
          const ord = await tx.order.findUnique({
            where: { id: payment.orderId },
            select: { status: true },
          });
          if (ord?.status === 10) {
            await tx.order.update({
              where: { id: payment.orderId },
              data: { status: 40 },
            });
            await tx.orderStatusLog.create({
              data: {
                orderId: payment.orderId,
                fromStatus: 10,
                toStatus: 40,
                reasonCode: "period_refund_full",
                reason: `按期退费全部审批通过，订单进入已退费终态`,
                operatorId: approverId,
                metadata: {
                  refundId,
                  totalHours,
                  totalAmount: plan.actualTotal,
                  mode: plan.mode,
                },
              },
            });
          }
        }
      }
    }

    return { refundId, refundPeriods: totalHours, refundAmount: plan.actualTotal, mode: plan.mode };
  });
  fireRefund("period-approve", result.refundId);
  return result;
}

// ========== 整单退费（Phase 4 — 多期 SKU 一键退） ==========

export interface OrderRefundPerPeriod {
  orderItemPeriodId: string;
  orderItemId: string;
  seqNo: number;
  season: string | null;
  seasonYear: number | null;
  periodHours: number;
  consumedHours: number;
  remainsHours: number;
  tuition: number;
  textbookPaid: number;
  textbookRevenueRecognized: boolean;
  theoreticalTuition: number;
  theoreticalTextbook: number;
  theoreticalSubtotal: number;
}

export interface OrderRefundPlan {
  mode: "order";
  orderId: string;
  orderNo: string;
  perPeriod: OrderRefundPerPeriod[];
  totalRemainsHours: number;
  theoreticalTotal: number;
  actualTotal: number;
  difference: number; // actualTotal - theoreticalTotal（>0 多退，<0 少退）
  differenceReason?: string;
  comment?: string;
}

/** 计算订单的整单退费理论值（复用 calcPeriodRefund，过滤 refundedAt 期，strip 仅 partial 字段） */
function calcOrderRefundPerPeriod(order: {
  items: Array<{
    id: string;
    periods: Array<{
      id: string; seqNo: number; season: string | null; seasonYear: number | null;
      periodHours: number; consumedHours: number;
      tuition: number; textbookPaid: number; textbookRevenueRecognized: boolean;
      refundedAt: Date | null;
    }>;
  }>;
}): OrderRefundPerPeriod[] {
  const perPeriod: OrderRefundPerPeriod[] = [];
  for (const item of order.items) {
    for (const p of item.periods) {
      if (p.refundedAt) continue;
      const calc = calcPeriodRefund({
        id: p.id, orderItemId: item.id, seqNo: p.seqNo,
        season: p.season, seasonYear: p.seasonYear,
        periodHours: p.periodHours, consumedHours: p.consumedHours,
        tuition: p.tuition, textbookPaid: p.textbookPaid,
        textbookRevenueRecognized: p.textbookRevenueRecognized,
        classId: null,
      });
      // OrderRefundPerPeriod 不带 classId / needsSplit
      const { classId: _c, needsSplit: _n, ...rest } = calc;
      void _c; void _n;
      perPeriod.push(rest);
    }
  }
  return perPeriod;
}

/** 预览整单退费（只读）*/
export async function previewOrderRefund(orderId: string, orgScope: OrgScopeInput) {
  const order = await prisma.order.findFirst({
    where: { id: orderId, ...orderScopeWhere(orgScope) },
    include: {
      items: {
        include: { periods: { orderBy: { seqNo: "asc" } } },
      },
    },
  });
  if (!order) throw new Error("订单不存在");
  if (order.status === 40) throw new Error("订单已退费完成，无需再退");
  if (order.status !== 10) throw new Error("仅已对账订单可申请整单退费");
  if (!order.items.some((i) => i.periods.length >= 2)) {
    throw new Error("订单非多期，请使用单期退费");
  }

  const perPeriod = calcOrderRefundPerPeriod(order);
  if (perPeriod.length === 0) throw new Error("订单所有期都已退费，无可退项");

  const theoreticalTotal = perPeriod.reduce((s, p) => s + p.theoreticalSubtotal, 0);
  const totalRemainsHours = perPeriod.reduce((s, p) => s + p.remainsHours, 0);
  const isAllUnconsumed = perPeriod.every((p) => p.consumedHours === 0);

  return {
    orderId,
    orderNo: order.no,
    payPrice: order.payPrice,
    perPeriod,
    theoreticalTotal,
    totalRemainsHours,
    isAllUnconsumed,
  };
}

/**
 * 创建整单退费申请
 * - 重算 theoretical 防客户端篡改
 * - 校验 actualAmount 与 theoretical 差额规则
 * - actualAmount > theoretical → 仅 super_admin/campus_admin 允许
 */
export async function createOrderRefundRequest(
  input: {
    orderId: string;
    actualAmount: number;
    differenceReason?: string;
    comment?: string;
    confirmText?: string; // "OVER" 仅在 actual > theoretical 时校验
  },
  ctx: { userId: string; isSuperAdmin: boolean; roles: string[]; orgScope: OrgScopeInput },
) {
  const refund = await runScopedTx(async (tx) => {
    const order = await tx.order.findFirst({
      where: { id: input.orderId, ...orderScopeWhere(ctx.orgScope) },
      include: {
        items: { include: { periods: { orderBy: { seqNo: "asc" } } } },
        payment: { select: { id: true } },
      },
    });
    if (!order) throw new Error("订单不存在");
    if (order.status === 40) throw new Error("订单已退费完成，无需再退");
    if (order.status !== 10) throw new Error("仅已对账订单可申请整单退费");
    if (!order.items.some((i) => i.periods.length >= 2)) {
      throw new Error("订单非多期，请使用单期退费");
    }

    // 校验：不存在该订单进行中或已通过的整单退
    const studentRefunds = await tx.refund.findMany({
      where: { studentId: order.studentId, refundType: 3, approvalStatus: { in: [0, 1] } },
      select: { plan: true, approvalStatus: true },
    });
    for (const r of studentRefunds) {
      const plan = r.plan as unknown as { mode?: string; orderId?: string } | null;
      if (plan?.mode === "order" && plan.orderId === input.orderId) {
        if (r.approvalStatus === 0) throw new Error("该订单已有待审批的整单退申请");
        if (r.approvalStatus === 1) throw new Error("该订单已完成整单退费");
      }
    }

    // 重算 theoretical（防客户端篡改）
    const perPeriod = calcOrderRefundPerPeriod(order);
    if (perPeriod.length === 0) throw new Error("订单所有期都已退费");
    const theoreticalTotal = perPeriod.reduce((s, p) => s + p.theoreticalSubtotal, 0);
    const totalRemainsHours = perPeriod.reduce((s, p) => s + p.remainsHours, 0);

    // 校验金额
    if (!Number.isInteger(input.actualAmount) || input.actualAmount < 0) {
      throw new Error("退款金额必须是非负整数（分）");
    }
    const diff = input.actualAmount - theoreticalTotal;
    if (diff !== 0) {
      if (!input.differenceReason || input.differenceReason.trim().length < 10) {
        throw new Error("实际金额与理论值不一致时，必须填写差额说明（至少 10 字）");
      }
    }
    if (diff > 0) {
      const isHighPriv = ctx.isSuperAdmin || ctx.roles.includes("campus_admin");
      if (!isHighPriv) throw new Error("仅超管/校区管理员可提交超过理论值的退款");
      if (input.confirmText !== "OVER") {
        throw new Error("超过理论值的退款必须输入 OVER 确认");
      }
    }

    const plan: OrderRefundPlan = {
      mode: "order",
      orderId: input.orderId,
      orderNo: order.no,
      perPeriod,
      totalRemainsHours,
      theoreticalTotal,
      actualTotal: input.actualAmount,
      difference: diff,
      differenceReason: input.differenceReason,
      comment: input.comment,
    };

    const organizationId = await resolveRefundOrgIdInTx(tx, {
      campusId: order.campusId,
      paymentId: order.payment?.id ?? null,
      orderId: input.orderId,
    });
    return tx.refund.create({
      data: {
        no: generateRefundNo(),
        refundType: 3,
        paymentId: order.payment?.id ?? null,
        studentId: order.studentId,
        courseId: order.items[0]?.courseId ?? null,
        campusId: order.campusId,
        organizationId,
        refundPeriods: totalRemainsHours,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        plan: plan as any,
        refundPrice: input.actualAmount,
        reason: input.comment ?? `整单退费 ¥${(input.actualAmount / 100).toFixed(2)}`,
        approvalStatus: 0,
        operatorId: ctx.userId,
        status: 0,
      },
    });
  });
  fireRefund("order-create", refund.id);
  return refund;
}

/**
 * 审批通过整单退费
 * - 各期 OrderItemPeriod 标 refundedAt + refundAmount + textbookRevenueRecognized=true
 * - ClassHour 余额清零（period/periodRemains/tuition/tuitionRemains 全减）
 * - 写 ClassHourLedger REFUND entry
 * - 写 OrderStatusLog reasonCode="order_full_refund"
 * - Order.status: 10→40（已退费终态）
 */
export async function approveOrderRefund(
  refundId: string,
  approverId: string,
  comment: string | undefined,
  orgScope: OrgScopeInput,
) {
  const result = await runScopedTx(async (tx) => {
    const refund = await tx.refund.findFirst({
      where: { id: refundId, ...refundScopeWhere(orgScope) },
    });
    if (!refund) throw new Error("退款记录不存在");
    if (refund.refundType !== 3) throw new Error("仅整单退费可走此接口");
    if (refund.approvalStatus !== 0) throw new Error("仅待审批状态可操作");
    if (!refund.plan) throw new Error("退款 plan 数据缺失");

    const plan = refund.plan as unknown as OrderRefundPlan;
    if (plan.mode !== "order") throw new Error("plan.mode 不正确");

    const orderId = plan.orderId;

    // 重新校验各期未被其他退款锁定
    for (const p of plan.perPeriod) {
      const cur = await tx.orderItemPeriod.findUnique({
        where: { id: p.orderItemPeriodId },
        select: { refundedAt: true, seqNo: true },
      });
      if (!cur) throw new Error(`期 ${p.seqNo} 不存在`);
      if (cur.refundedAt) throw new Error(`期 ${p.seqNo} 已被其他退款标记，本审批失败`);
    }

    // 标记每期已退（按理论占比分摊 actualAmount 到每期）
    for (const p of plan.perPeriod) {
      const ratio = plan.theoreticalTotal > 0
        ? p.theoreticalSubtotal / plan.theoreticalTotal
        : (1 / plan.perPeriod.length);
      const periodActualRefund = Math.round(plan.actualTotal * ratio);
      await tx.orderItemPeriod.update({
        where: { id: p.orderItemPeriodId },
        data: {
          refundedAt: new Date(),
          refundAmount: periodActualRefund,
          textbookRevenueRecognized: true, // 防教材重退
        },
      });
    }

    // 整单退：清零该订单每个 OrderItem 的【所有】ClassHour 余额
    // (现行体系一个 OrderItem 有正规/假期多条,findFirst 会漏退 → 改 findMany 全清)
    const refundItemIds = [...new Set(plan.perPeriod.map((p) => p.orderItemId))];
    const orderChs = await tx.classHour.findMany({
      where: { orderItemId: { in: refundItemIds }, deprecated: false },
    });
    for (const ch of orderChs) {
      const periodDecrement = ch.periodRemains;
      const tuitionDecrement = ch.tuitionRemains;
      if (periodDecrement <= 0 && tuitionDecrement <= 0) continue;
      await tx.classHour.update({
        where: { id: ch.id },
        data: {
          period: { decrement: periodDecrement },
          periodRemains: { decrement: periodDecrement },
          tuition: { decrement: tuitionDecrement },
          tuitionRemains: { decrement: tuitionDecrement },
        },
      });
      await tx.classHourLedger.create({
        data: {
          classHourId: ch.id,
          entryType: "REFUND",
          delta: -periodDecrement,
          balanceAfter: Math.max(0, ch.periodRemains - periodDecrement),
          sourceType: "refund",
          sourceId: refund.id,
          description: `整单退费：${periodDecrement} 课时${ch.accountType ? `（${ch.accountType}）` : ""}`,
          operatorId: approverId,
        },
      });
    }

    // 更新 Refund
    await tx.refund.update({
      where: { id: refundId },
      data: {
        approvalStatus: 1,
        approverId,
        approvedAt: new Date(),
        approveComment: comment,
      },
    });

    if (refund.paymentId) {
      await reverseInterEntitySettlement(tx, refund.paymentId, refundId, refund.refundPrice); // P2-B 冲销代收（整单退）
    }

    // Order.status: 10→40（已退费终态）
    await tx.order.update({
      where: { id: orderId },
      data: { status: 40 },
    });

    // 写 OrderStatusLog
    await tx.orderStatusLog.create({
      data: {
        orderId,
        fromStatus: 10,
        toStatus: 40,
        reasonCode: "order_full_refund",
        reason: comment ?? `整单退费审批通过 ¥${(refund.refundPrice / 100).toFixed(2)}`,
        operatorId: approverId,
        metadata: {
          refundId,
          theoreticalTotal: plan.theoreticalTotal,
          actualTotal: plan.actualTotal,
          difference: plan.difference,
          differenceReason: plan.differenceReason,
          totalRemainsHours: plan.totalRemainsHours,
          perPeriodCount: plan.perPeriod.length,
        },
      },
    });

    return {
      refundId,
      refundPeriods: refund.refundPeriods ?? 0,
      refundAmount: refund.refundPrice,
    };
  });
  fireRefund("order-approve", result.refundId);
  return result;
}

/** 确认退款成功（模拟） */
export async function confirmRefund(refundId: string, orgScope: OrgScopeInput) {
  const result = await runScopedTx(async (tx) => {
    const refund = await tx.refund.findFirst({
      where: { id: refundId, ...refundScopeWhere(orgScope) },
      include: { payment: true },
    });
    if (!refund) throw new Error("退款记录不存在");
    if (refund.status !== 0) throw new Error("退款状态不允许");

    await tx.refund.update({
      where: { id: refundId },
      data: { status: 10, successTime: new Date() },
    });
    if (refund.paymentId) {
      await reverseInterEntitySettlement(tx, refund.paymentId, refundId, refund.refundPrice); // P2-B 冲销代收（通用确认退款）
    }

    // 若关联 payment，检查是否全额退款 → 更新 Payment 状态
    if (refund.paymentId && refund.payment) {
      // 当前 refund 上面已 update 成 status=10，PG read-your-writes 会让它被下面 aggregate 计入；
      // 故 aggregate 显式排除当前 refund（id:{not:refundId}），再单独 + 当前金额，避免双算。
      const allRefunds = await tx.refund.aggregate({
        where: { paymentId: refund.paymentId, status: 10, id: { not: refundId } },
        _sum: { refundPrice: true },
      });
      const totalRefunded = (allRefunds._sum.refundPrice || 0) + refund.refundPrice;

      if (totalRefunded >= refund.payment.price) {
        await tx.payment.update({
          where: { id: refund.paymentId },
          data: { status: 20 },
        });
      }
    }

    return { success: true };
  });
  fireRefund("confirm", refundId);
  return result;
}
