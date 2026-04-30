import { prisma } from "@/lib/prisma";
import type {
  CreateRefundInput,
  RefundQueryInput,
  ClassHourRefundCalcInput,
  ClassHourRefundExecuteInput,
} from "@/schemas/finance";
import { z } from "zod";
import type { periodRefundRequestSchema } from "@/schemas/finance";
import * as Balance from "./class-hour-balance.service";
type PeriodRefundInput = z.infer<typeof periodRefundRequestSchema>;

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

// ========== 按课时退款（FIFO createdAt asc，教材不退） ==========

/**
 * 预览按课时退款（只读）
 * 按 FIFO 计算跨多条 ClassHour 的退款计划和总金额
 */
export async function previewClassHourRefund(input: ClassHourRefundCalcInput) {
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
  operatorId?: string,
) {
  return prisma.$transaction(async (tx) => {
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

    return tx.refund.create({
      data: {
        no: generateRefundNo(),
        refundType: 1,
        paymentId: input.paymentId,
        studentId: input.studentId,
        courseId: input.courseId,
        campusId: student?.campusId,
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
}

/**
 * 审批通过：按冻结的 plan 执行扣减 + 写 REFUND Ledger
 * 仅记账（status 保持 0=未打款），后续迭代接入线上退款时置为 10
 */
export async function approveClassHourRefund(refundId: string, approverId: string, comment?: string) {
  return prisma.$transaction(async (tx) => {
    const refund = await tx.refund.findUnique({ where: { id: refundId } });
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
}

/** 审批拒绝：仅更新状态，不动 ClassHour */
export async function rejectClassHourRefund(refundId: string, approverId: string, comment?: string) {
  const refund = await prisma.refund.findUnique({ where: { id: refundId } });
  if (!refund) throw new Error("退款记录不存在");
  if (refund.approvalStatus !== 0) throw new Error("仅待审批状态可操作");

  return prisma.refund.update({
    where: { id: refundId },
    data: {
      approvalStatus: 2,
      approverId,
      approvedAt: new Date(),
      approveComment: comment,
    },
  });
}

/** 查询课时退款列表（带审批状态筛选） */
export async function queryClassHourRefunds(params: {
  campusId?: string;
  studentId?: string;
  approvalStatus?: number;
  page: number;
  pageSize: number;
}) {
  const { campusId, studentId, approvalStatus, page, pageSize } = params;
  const skip = (page - 1) * pageSize;

  const where: Record<string, unknown> = { refundType: 1 };
  if (campusId) where.campusId = campusId;
  if (studentId) where.studentId = studentId;
  if (approvalStatus !== undefined) where.approvalStatus = approvalStatus;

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

// ========== 按期退款（Phase 4 批次 3） ==========

/** 预览按期退费（只读）— 返回每期明细 + 合计金额 */
export async function previewPeriodRefund(input: PeriodRefundInput) {
  const periods = await prisma.orderItemPeriod.findMany({
    where: { orderItemId: input.orderItemId, seqNo: { in: input.seqNos } },
    orderBy: { seqNo: "asc" },
  });
  if (periods.length !== input.seqNos.length) {
    throw new Error("部分期不存在");
  }
  for (const p of periods) {
    if (p.consumedHours > 0) throw new Error(`第 ${p.seqNo} 期已消耗课时，不能整期退费`);
    if (p.refundedAt) throw new Error(`第 ${p.seqNo} 期已退费`);
  }
  const totalTuition = periods.reduce((s, p) => s + p.tuition, 0);
  const totalTextbook = periods.reduce((s, p) => s + p.textbookPaid, 0);
  const totalAmount = totalTuition + totalTextbook;
  const totalHours = periods.reduce((s, p) => s + p.periodHours, 0);
  return {
    periods: periods.map((p) => ({
      id: p.id, seqNo: p.seqNo, periodHours: p.periodHours,
      tuition: p.tuition, textbookPaid: p.textbookPaid,
      season: p.season, seasonYear: p.seasonYear,
    })),
    totalAmount,
    totalHours,
    totalTuition,
    totalTextbook,
  };
}

/** 创建按期退费申请（事务）— 生成 Refund(refundType=2) */
export async function createPeriodRefundRequest(input: PeriodRefundInput, operatorId?: string) {
  return prisma.$transaction(async (tx) => {
    // 查 periods + 校验
    const periods = await tx.orderItemPeriod.findMany({
      where: { orderItemId: input.orderItemId, seqNo: { in: input.seqNos } },
      orderBy: { seqNo: "asc" },
    });
    if (periods.length !== input.seqNos.length) throw new Error("部分期不存在");
    for (const p of periods) {
      if (p.consumedHours > 0) throw new Error(`第 ${p.seqNo} 期已消耗课时，不能整期退费`);
      if (p.refundedAt) throw new Error(`第 ${p.seqNo} 期已退费`);
    }
    const totalAmount = periods.reduce((s, p) => s + p.tuition + p.textbookPaid, 0);
    const totalHours = periods.reduce((s, p) => s + p.periodHours, 0);

    // 从 OrderItem → Order 拿 campus / student / payment
    const orderItem = await tx.orderItem.findUnique({
      where: { id: input.orderItemId },
      select: {
        courseId: true,
        order: {
          select: {
            campusId: true, studentId: true,
            payment: { select: { id: true } },
          },
        },
      },
    });
    if (!orderItem) throw new Error("订单项不存在");

    // plan 结构：每期的 id + 金额（供审批时精确记账）
    const plan = periods.map((p) => ({
      orderItemPeriodId: p.id, seqNo: p.seqNo,
      periodHours: p.periodHours,
      tuition: p.tuition, textbookPaid: p.textbookPaid,
      amount: p.tuition + p.textbookPaid,
    }));

    return tx.refund.create({
      data: {
        no: generateRefundNo(),
        refundType: 2,
        paymentId: orderItem.order.payment?.id ?? null,
        studentId: orderItem.order.studentId,
        courseId: orderItem.courseId,
        campusId: orderItem.order.campusId,
        refundPeriods: totalHours,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        plan: plan as any,
        refundPrice: totalAmount,
        reason: input.reason,
        approvalStatus: 0,
        operatorId,
        status: 0,
      },
    });
  });
}

/** 审批通过按期退费（事务）— 减 ClassHour、标记期已退、写 Ledger */
export async function approvePeriodRefund(refundId: string, approverId: string, comment?: string) {
  return prisma.$transaction(async (tx) => {
    const refund = await tx.refund.findUnique({ where: { id: refundId } });
    if (!refund) throw new Error("退款记录不存在");
    if (refund.refundType !== 2) throw new Error("仅按期退费可走此接口");
    if (refund.approvalStatus !== 0) throw new Error("仅待审批状态可操作");
    if (!refund.plan) throw new Error("退款 plan 数据缺失");

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const plan = refund.plan as any as Array<{
      orderItemPeriodId: string; seqNo: number; periodHours: number;
      tuition: number; textbookPaid: number; amount: number;
    }>;

    let totalHours = 0, totalAmount = 0;
    // 按 orderItem 归集 ClassHour 扣减（一个 OrderItem 一条 ClassHour）
    const byOrderItem = new Map<string, { hours: number; amount: number }>();

    for (const p of plan) {
      // 重新校验（并发安全）
      const cur = await tx.orderItemPeriod.findUnique({
        where: { id: p.orderItemPeriodId },
        select: { orderItemId: true, consumedHours: true, refundedAt: true, tuition: true, textbookPaid: true },
      });
      if (!cur) throw new Error(`期 ${p.orderItemPeriodId} 不存在`);
      if (cur.consumedHours > 0) throw new Error(`第 ${p.seqNo} 期已消耗课时，不能退`);
      if (cur.refundedAt) throw new Error(`第 ${p.seqNo} 期已退费`);

      await tx.orderItemPeriod.update({
        where: { id: p.orderItemPeriodId },
        data: { refundedAt: new Date(), refundAmount: p.amount },
      });

      const agg = byOrderItem.get(cur.orderItemId) ?? { hours: 0, amount: 0 };
      agg.hours += p.periodHours;
      agg.amount += p.amount;
      byOrderItem.set(cur.orderItemId, agg);

      totalHours += p.periodHours;
      totalAmount += p.amount;
    }

    // 按 OrderItem 减 ClassHour 余额 + 写 REFUND Ledger
    for (const [orderItemId, { hours, amount }] of byOrderItem) {
      const ch = await tx.classHour.findFirst({
        where: { orderItemId, deprecated: false },
      });
      if (!ch) continue;
      await tx.classHour.update({
        where: { id: ch.id },
        data: {
          period: { decrement: hours },
          periodRemains: { decrement: hours },
          tuition: { decrement: amount },
          tuitionRemains: { decrement: amount },
        },
      });
      await tx.classHourLedger.create({
        data: {
          classHourId: ch.id,
          entryType: "REFUND",
          delta: -hours,
          balanceAfter: Math.max(0, ch.periodRemains - hours),
          sourceType: "refund",
          sourceId: refund.id,
          description: `按期退费：${hours} 课时 ¥${(amount / 100).toFixed(2)}`,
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

    return { refundId, refundPeriods: totalHours, refundAmount: totalAmount };
  });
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

    // 若关联 payment，检查是否全额退款 → 更新 Payment 状态
    if (refund.paymentId && refund.payment) {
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
    }

    return { success: true };
  });
}
