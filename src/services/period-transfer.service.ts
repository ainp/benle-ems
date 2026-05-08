/**
 * 学员转期 Service（v2.0：差价支持 + 合同作废重签）
 *
 * 转期规则（用户决策 2026-05-07）：
 *   - 春↔秋 / 寒↔暑：same（免费，立即生效）
 *   - 春/秋 → 寒/暑：downgrade（退差价，走 Refund 审批）
 *   - 寒/暑 → 春/秋：upgrade（补差价，走补差订单支付）
 *
 * 差价口径：订单实付派 — 见 lib/period-transfer-helpers.ts
 */

import { prisma } from "@/lib/prisma";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { SeasonCode } from "@/lib/season";
import {
  classifyTransfer,
  calcPriceDeltaCents,
  voidAndReplaceAgreementsForPeriod,
  syncClassHourForTransfer,
  type TransferKind,
} from "@/lib/period-transfer-helpers";

type TxClient = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

export type { TransferKind };
export { classifyTransfer };

function generateRefundNo(): string {
  const d = new Date();
  const date = [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("");
  return `R${date}${String(Math.floor(Math.random() * 999999)).padStart(6, "0")}`;
}

export interface TransferRequest {
  fromPeriodId: string;
  toSeason: SeasonCode;
  toSeasonYear: number;
  toClassId?: string | null;
  note?: string;
  operatorId?: string;
}

/** 预检：返回转期类型 + 差价 + 源期快照 */
export async function previewTransfer(req: TransferRequest) {
  const period = await prisma.orderItemPeriod.findUnique({
    where: { id: req.fromPeriodId },
    include: {
      orderItem: {
        select: {
          id: true, courseId: true, courseName: true,
          order: { select: { id: true, status: true, campusId: true, studentId: true } },
        },
      },
    },
  });
  if (!period) throw new Error("期不存在");
  if (period.consumedHours > 0) throw new Error("已消耗课时的期不可转");
  if (period.refundedAt) throw new Error("已退费的期不可转");
  if (period.season == null || period.seasonYear == null) {
    throw new Error("不分季节（rolling）的期次不支持换季转期，仅可手动改班");
  }
  // 同期已有 pending transfer：必须先撤销
  const existingPending = await prisma.periodTransfer.findFirst({
    where: { fromPeriodId: period.id, status: "pending" },
    select: { id: true },
  });
  if (existingPending) throw new Error("该期已有待处理转期，请先在订单详情撤销");

  const fromSeason = period.season as SeasonCode;
  const fromSeasonYear = period.seasonYear as number;
  if (fromSeason === req.toSeason && fromSeasonYear === req.toSeasonYear) {
    throw new Error("目标与源一致，无需转期");
  }

  const kind = classifyTransfer(fromSeason, req.toSeason);
  if (req.toClassId) {
    const cls = await prisma.class.findUnique({
      where: { id: req.toClassId },
      select: { courseId: true, deletedAt: true },
    });
    if (!cls || cls.deletedAt) throw new Error("目标班级不存在");
    if (period.orderItem.courseId && cls.courseId !== period.orderItem.courseId) {
      throw new Error("目标班级课程与订单课程不一致");
    }
  }

  // same 同档差价 = 0；upgrade/downgrade 必须能找到参考期
  const priceDeltaCents = kind === "same"
    ? 0
    : await calcPriceDeltaCents(prisma, period, req.toSeason);

  return {
    kind,
    priceDeltaCents,
    needsUpgradeOrder: kind === "upgrade",
    needsDowngradeRefund: kind === "downgrade",
    period: {
      id: period.id,
      orderItemId: period.orderItem.id,
      orderId: period.orderItem.order.id,
      orderStatus: period.orderItem.order.status,
      courseId: period.orderItem.courseId,
      courseName: period.orderItem.courseName,
      season: fromSeason, seasonYear: fromSeasonYear, classId: period.classId,
      tuition: period.tuition, periodHours: period.periodHours,
      textbookPaid: period.textbookPaid,
    },
    target: {
      season: req.toSeason,
      seasonYear: req.toSeasonYear,
      classId: req.toClassId ?? null,
    },
  };
}

/**
 * 执行转期
 * - same：事务内立即 settle（改 season + 作废合同 + 占位新合同）
 * - upgrade：创建 pending transfer + 由 UI 跳订单创建（携带 transferId + priceDeltaCents 作参考价）
 * - downgrade：创建 pending transfer + Refund(refundType=4) 待财务审批
 */
export async function transferPeriod(req: TransferRequest) {
  const preview = await previewTransfer(req);
  // 守卫：仅 Order.status=10 允许（与按期退费一致）
  if (preview.period.orderStatus !== 10) {
    throw new Error("订单未对账，无法发起转期");
  }

  return prisma.$transaction(async (tx) => {
    const fromSnapshot = {
      fromSeason: preview.period.season,
      fromSeasonYear: preview.period.seasonYear,
      fromClassId: preview.period.classId,
    };
    const toData = {
      toSeason: preview.target.season,
      toSeasonYear: preview.target.seasonYear,
      toClassId: preview.target.classId,
    };
    const baseTransferData = {
      fromPeriodId: preview.period.id,
      ...fromSnapshot,
      ...toData,
      transferKind: preview.kind,
      priceDeltaCents: preview.priceDeltaCents,
      operatorId: req.operatorId,
      note: req.note,
    };

    if (preview.kind === "same") {
      const settled = await settleTransferInTx(tx, {
        periodId: preview.period.id,
        orderItemId: preview.period.orderItemId,
        target: preview.target,
        priceDeltaCents: 0,
        operatorId: req.operatorId ?? null,
        description: `转期（同档免费）：${preview.period.season} → ${preview.target.season}`,
      });
      const transfer = await tx.periodTransfer.create({
        data: {
          ...baseTransferData,
          status: "active",
          voidedAgreementIds: settled.voidedAgreementIds,
          newAgreementIds: settled.newAgreementIds,
        },
      });
      return { kind: preview.kind, status: "active" as const, transfer, priceDeltaCents: 0 };
    }

    if (preview.kind === "upgrade") {
      const transfer = await tx.periodTransfer.create({
        data: { ...baseTransferData, status: "pending" },
      });
      // upgrade：UI 跳订单创建页（销售选 SKU 补差），订单创建时调 activatePendingTransfers
      return {
        kind: preview.kind,
        status: "pending" as const,
        transfer,
        priceDeltaCents: preview.priceDeltaCents,
      };
    }

    // downgrade：创建 Refund(refundType=4) 待财务审批
    const orderInfo = await tx.order.findUnique({
      where: { id: preview.period.orderId },
      select: { studentId: true, campusId: true, payment: { select: { id: true } } },
    });
    if (!orderInfo) throw new Error("订单不存在");
    const refund = await tx.refund.create({
      data: {
        no: generateRefundNo(),
        refundType: 4,
        studentId: orderInfo.studentId,
        courseId: preview.period.courseId,
        campusId: orderInfo.campusId,
        paymentId: orderInfo.payment?.id ?? null,
        plan: {
          source: "period_transfer",
          fromPeriodId: preview.period.id,
          fromSeason: preview.period.season,
          fromSeasonYear: preview.period.seasonYear,
          toSeason: preview.target.season,
          toSeasonYear: preview.target.seasonYear,
          periodHours: preview.period.periodHours,
        } as Prisma.InputJsonValue,
        refundPrice: -preview.priceDeltaCents, // priceDelta < 0，退款金额取正
        reason: req.note ?? `转期退差：${preview.period.season} → ${preview.target.season}`,
        approvalStatus: 0,
        operatorId: req.operatorId,
        status: 0,
      },
    });
    const transfer = await tx.periodTransfer.create({
      data: { ...baseTransferData, status: "pending", refundId: refund.id },
    });
    return {
      kind: preview.kind,
      status: "pending" as const,
      transfer,
      priceDeltaCents: preview.priceDeltaCents,
      refundId: refund.id,
    };
  });
}

/** 撤销 pending transfer：取消补差订单 / 拒绝 Refund / 标 cancelled */
export async function cancelTransfer(transferId: string, operatorId: string) {
  return prisma.$transaction(async (tx) => {
    const transfer = await tx.periodTransfer.findUnique({
      where: { id: transferId },
      include: { upgradeOrder: { select: { id: true, status: true } } },
    });
    if (!transfer) throw new Error("转期记录不存在");
    if (transfer.status !== "pending") throw new Error("仅 pending 状态可撤销");

    // upgrade：补差订单未付款（status=0）才能撤
    if (transfer.transferKind === "upgrade" && transfer.upgradeOrderId) {
      if (transfer.upgradeOrder?.status !== 0) {
        throw new Error("补差订单已付款，请先走退款流程");
      }
      await tx.order.update({
        where: { id: transfer.upgradeOrderId },
        data: {
          status: 30,
          cancelledAt: new Date(),
          cancelledById: operatorId,
          cancelReasonCode: "operational_void",
          cancelReason: "转期撤销",
        },
      });
    }

    // downgrade：Refund 未审批（approvalStatus=0）才能撤
    if (transfer.transferKind === "downgrade" && transfer.refundId) {
      const refund = await tx.refund.findUnique({
        where: { id: transfer.refundId },
        select: { approvalStatus: true },
      });
      if (!refund) throw new Error("关联退款单不存在");
      if (refund.approvalStatus !== 0) {
        throw new Error("退款单已审批，请联系财务作废");
      }
      await tx.refund.update({
        where: { id: transfer.refundId },
        data: { approvalStatus: 2, approverId: operatorId, approvedAt: new Date(), approveComment: "转期撤销" },
      });
    }

    await tx.periodTransfer.update({
      where: { id: transferId },
      data: { status: "cancelled" },
    });
    return { transferId, status: "cancelled" };
  });
}

/**
 * settle 单条转期（事务内调用）
 * - 改 OrderItemPeriod.season/seasonYear/classId
 * - 写 OrderItemPeriod.tuition += priceDeltaCents（差价同步）
 * - 同步 ClassHour 余额
 * - 作废旧合同 + 创建新合同占位
 */
async function settleTransferInTx(
  tx: TxClient,
  args: {
    periodId: string;
    orderItemId: string;
    target: { season: string; seasonYear: number; classId: string | null };
    priceDeltaCents: number;
    operatorId: string | null;
    description: string;
  },
): Promise<{ voidedAgreementIds: Prisma.InputJsonValue; newAgreementIds: Prisma.InputJsonValue }> {
  await tx.orderItemPeriod.update({
    where: { id: args.periodId },
    data: {
      season: args.target.season,
      seasonYear: args.target.seasonYear,
      classId: args.target.classId,
      tuition: args.priceDeltaCents !== 0 ? { increment: args.priceDeltaCents } : undefined,
    },
  });
  if (args.priceDeltaCents !== 0) {
    await syncClassHourForTransfer(
      tx, args.orderItemId, args.priceDeltaCents,
      args.periodId, args.operatorId, args.description,
    );
  }
  const ag = await voidAndReplaceAgreementsForPeriod(tx, args.periodId);
  return {
    voidedAgreementIds: ag.voidedIds as unknown as Prisma.InputJsonValue,
    newAgreementIds: (ag.newId ? [ag.newId] : []) as unknown as Prisma.InputJsonValue,
  };
}

/**
 * 激活 pending upgrade transfer（订单创建时调用）
 * 二次校验 period + settle
 */
export async function activatePendingTransfers(
  tx: TxClient | Prisma.TransactionClient,
  transferIds: string[],
  upgradeOrderId: string,
) {
  if (transferIds.length === 0) return { activated: 0 };
  const transfers = await tx.periodTransfer.findMany({
    where: { id: { in: transferIds }, status: "pending" },
    include: { fromPeriod: { select: { id: true, orderItemId: true, consumedHours: true, refundedAt: true } } },
  });
  let activated = 0;
  for (const t of transfers) {
    if (t.fromPeriod.consumedHours > 0) throw new Error(`转期源期已消耗课时`);
    if (t.fromPeriod.refundedAt) throw new Error(`转期源期已退费`);
    const settled = await settleTransferInTx(tx as TxClient, {
      periodId: t.fromPeriodId,
      orderItemId: t.fromPeriod.orderItemId,
      target: { season: t.toSeason, seasonYear: t.toSeasonYear, classId: t.toClassId },
      priceDeltaCents: t.priceDeltaCents ?? 0,
      operatorId: t.operatorId,
      description: `升档补差：${t.fromSeason} → ${t.toSeason}（订单 ${upgradeOrderId}）`,
    });
    await tx.periodTransfer.update({
      where: { id: t.id },
      data: {
        status: "active",
        upgradeOrderId,
        voidedAgreementIds: settled.voidedAgreementIds,
        newAgreementIds: settled.newAgreementIds,
      },
    });
    activated++;
  }
  return { activated };
}

/**
 * 完成 downgrade transfer（财务审批通过 Refund(refundType=4) 后调用）
 * - settle period（改 season + 减 tuition + ClassHour）
 * - 作废旧合同 + 占位新合同
 */
export async function completeDowngradeTransfer(refundId: string, approverId: string) {
  return prisma.$transaction(async (tx) => {
    const transfer = await tx.periodTransfer.findFirst({
      where: { refundId, status: "pending" },
      include: { fromPeriod: { select: { id: true, orderItemId: true, consumedHours: true, refundedAt: true } } },
    });
    if (!transfer) throw new Error("未找到关联转期记录或已激活");
    if (transfer.fromPeriod.consumedHours > 0) throw new Error("源期已消耗课时");
    if (transfer.fromPeriod.refundedAt) throw new Error("源期已退费");

    const settled = await settleTransferInTx(tx as TxClient, {
      periodId: transfer.fromPeriodId,
      orderItemId: transfer.fromPeriod.orderItemId,
      target: { season: transfer.toSeason, seasonYear: transfer.toSeasonYear, classId: transfer.toClassId },
      priceDeltaCents: transfer.priceDeltaCents ?? 0,
      operatorId: approverId,
      description: `降档退差：${transfer.fromSeason} → ${transfer.toSeason}`,
    });
    await tx.periodTransfer.update({
      where: { id: transfer.id },
      data: {
        status: "active",
        voidedAgreementIds: settled.voidedAgreementIds,
        newAgreementIds: settled.newAgreementIds,
      },
    });
    return { transferId: transfer.id, status: "active" };
  });
}

/** 查 period 的转期历史 */
export async function getTransferHistory(periodId: string) {
  return prisma.periodTransfer.findMany({
    where: { fromPeriodId: periodId },
    orderBy: { createdAt: "desc" },
    include: {
      operator: { select: { id: true, nickname: true } },
      upgradeOrder: { select: { id: true, no: true, status: true } },
      refund: { select: { id: true, no: true, approvalStatus: true } },
    },
  });
}
