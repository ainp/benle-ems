/**
 * 学员转期 Service（v2.1：含教材差价 + 自动补差订单 + 合同 PDF 异步）
 *
 * 流程：
 *   - same（春↔秋 / 寒↔暑）：免费立即生效
 *   - upgrade（寒/暑→春/秋）：service 自动创建金额锁定的补差订单，UI 不再选 SKU
 *   - downgrade（春/秋→寒/暑）：创建 Refund(refundType=4) 待财务审批
 *
 * 差价：学费 + 教材（textbookGoodsId 不同时计算），见 lib/period-transfer-helpers.ts
 */

import { prisma } from "@/lib/prisma";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { SeasonCode } from "@/lib/season";
import {
  classifyTransfer,
  calcTransferDelta,
  voidAndReplaceAgreementsForPeriod,
  syncClassHourForTransfer,
  triggerAgreementPdfGenerationAsync,
  reseqOrderItemPeriods,
  type TransferKind,
  type TransferDelta,
} from "@/lib/period-transfer-helpers";

type TxClient = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

export type { TransferKind };
export { classifyTransfer };

function genNo(prefix: string): string {
  const d = new Date();
  const date = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("");
  return `${prefix}${date}${String(Math.floor(Math.random() * 999999)).padStart(6, "0")}`;
}

export interface TransferRequest {
  fromPeriodId: string;
  toSeason: SeasonCode;
  toSeasonYear: number;
  toClassId?: string | null;
  note?: string;
  operatorId?: string;
}

/** 预检：返回转期类型 + 学费/教材差价 + 源期快照 */
export async function previewTransfer(req: TransferRequest) {
  const period = await prisma.orderItemPeriod.findUnique({
    where: { id: req.fromPeriodId },
    include: {
      orderItem: {
        select: {
          id: true, courseId: true, courseName: true,
          order: { select: { id: true, status: true, campusId: true, studentId: true, sellerId: true } },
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
      where: { id: req.toClassId }, select: { courseId: true, deletedAt: true },
    });
    if (!cls || cls.deletedAt) throw new Error("目标班级不存在");
    if (period.orderItem.courseId && cls.courseId !== period.orderItem.courseId) {
      throw new Error("目标班级课程与订单课程不一致");
    }
  }

  const delta: TransferDelta = kind === "same"
    ? { tuitionDeltaCents: 0, textbookDeltaCents: 0, totalDeltaCents: 0, refTextbook: null }
    : await calcTransferDelta(prisma, period, req.toSeason);

  return {
    kind,
    priceDeltaCents: delta.totalDeltaCents,
    tuitionDeltaCents: delta.tuitionDeltaCents,
    textbookDeltaCents: delta.textbookDeltaCents,
    needsUpgradeOrder: kind === "upgrade",
    needsDowngradeRefund: kind === "downgrade",
    period: {
      id: period.id,
      orderItemId: period.orderItem.id,
      orderId: period.orderItem.order.id,
      orderStatus: period.orderItem.order.status,
      campusId: period.orderItem.order.campusId,
      studentId: period.orderItem.order.studentId,
      sellerId: period.orderItem.order.sellerId,
      courseId: period.orderItem.courseId,
      courseName: period.orderItem.courseName,
      season: fromSeason, seasonYear: fromSeasonYear, classId: period.classId,
      tuition: period.tuition, periodHours: period.periodHours,
      textbookPaid: period.textbookPaid,
    },
    target: { season: req.toSeason, seasonYear: req.toSeasonYear, classId: req.toClassId ?? null },
    refTextbook: delta.refTextbook,
  };
}

const SEASON_TAG_CN: Record<SeasonCode, string> = { spring: "春", summer: "暑", autumn: "秋", winter: "寒" };

/** 三分支执行：same 立即生效 / upgrade 自动建补差订单 / downgrade 走 Refund 审批 */
export async function transferPeriod(req: TransferRequest) {
  const preview = await previewTransfer(req);
  if (preview.period.orderStatus !== 10) throw new Error("订单未对账，无法发起转期");

  const result = await prisma.$transaction(async (tx) => {
    const baseTransferData = {
      fromPeriodId: preview.period.id,
      fromSeason: preview.period.season, fromSeasonYear: preview.period.seasonYear, fromClassId: preview.period.classId,
      toSeason: preview.target.season, toSeasonYear: preview.target.seasonYear, toClassId: preview.target.classId,
      transferKind: preview.kind,
      priceDeltaCents: preview.priceDeltaCents,
      operatorId: req.operatorId,
      note: req.note,
    };

    if (preview.kind === "same") {
      const settled = await settleTransferInTx(tx, preview, 0, req.operatorId ?? null,
        `同档转期：${preview.period.season}${preview.period.seasonYear} → ${preview.target.season}${preview.target.seasonYear}`);
      const transfer = await tx.periodTransfer.create({
        data: {
          ...baseTransferData, status: "active",
          voidedAgreementIds: settled.voidedAgreementIds, newAgreementIds: settled.newAgreementIds,
        },
      });
      return { kind: preview.kind, status: "active" as const, transfer, priceDeltaCents: 0, newAgreementIds: settled.newAgreementIds, pdfPending: settled.pdfPending };
    }

    if (preview.kind === "upgrade") {
      // 自动创建金额锁定的补差订单（fake item: 无 courseId/skuId/goodsId → ClassHour 不生成）
      const seasonTag = `转期补差: ${preview.period.seasonYear}${SEASON_TAG_CN[preview.period.season as SeasonCode]} → ${preview.target.seasonYear}${SEASON_TAG_CN[preview.target.season as SeasonCode]}`;
      const order = await tx.order.create({
        data: {
          no: genNo("OT"),
          studentId: preview.period.studentId, campusId: preview.period.campusId,
          sellerId: preview.period.sellerId,
          totalPrice: preview.priceDeltaCents, payPrice: preview.priceDeltaCents,
          status: 0, approvalStatus: 0,
          remark: `${seasonTag}（来源期 ${preview.period.id}）`,
          items: { create: [{ courseName: seasonTag, period: 0, quantity: 1, originalPrice: preview.priceDeltaCents, payPrice: preview.priceDeltaCents }] },
        },
        select: { id: true, no: true },
      });
      const transfer = await tx.periodTransfer.create({
        data: { ...baseTransferData, status: "pending", upgradeOrderId: order.id },
      });
      return { kind: preview.kind, status: "pending" as const, transfer, priceDeltaCents: preview.priceDeltaCents, upgradeOrder: order };
    }

    // downgrade：创建 Refund(refundType=4)
    const orderInfo = await tx.order.findUnique({
      where: { id: preview.period.orderId },
      select: { studentId: true, campusId: true, payment: { select: { id: true } } },
    });
    if (!orderInfo) throw new Error("订单不存在");
    const refund = await tx.refund.create({
      data: {
        no: genNo("R"), refundType: 4,
        studentId: orderInfo.studentId, courseId: preview.period.courseId, campusId: orderInfo.campusId,
        paymentId: orderInfo.payment?.id ?? null,
        plan: {
          source: "period_transfer",
          fromPeriodId: preview.period.id,
          fromSeason: preview.period.season, fromSeasonYear: preview.period.seasonYear,
          toSeason: preview.target.season, toSeasonYear: preview.target.seasonYear,
          periodHours: preview.period.periodHours,
          tuitionDeltaCents: preview.tuitionDeltaCents,
          textbookDeltaCents: preview.textbookDeltaCents,
        } as Prisma.InputJsonValue,
        refundPrice: -preview.priceDeltaCents,
        reason: req.note ?? `转期退差：${preview.period.season} → ${preview.target.season}`,
        approvalStatus: 0, operatorId: req.operatorId, status: 0,
      },
    });
    const transfer = await tx.periodTransfer.create({
      data: { ...baseTransferData, status: "pending", refundId: refund.id },
    });
    return { kind: preview.kind, status: "pending" as const, transfer, priceDeltaCents: preview.priceDeltaCents, refundId: refund.id };
  });

  // 事务外：fire-and-forget 触发新合同 PDF（仅 same 路径会有；upgrade/downgrade 在 settle 时才有）
  if ("newAgreementIds" in result && result.pdfPending && Array.isArray(result.newAgreementIds)) {
    const ids = result.newAgreementIds.filter((x): x is string => typeof x === "string");
    triggerAgreementPdfGenerationAsync(ids);
  }
  return result;
}

/** 撤销 pending transfer */
export async function cancelTransfer(transferId: string, operatorId: string) {
  return prisma.$transaction(async (tx) => {
    const transfer = await tx.periodTransfer.findUnique({
      where: { id: transferId },
      include: { upgradeOrder: { select: { id: true, status: true } } },
    });
    if (!transfer) throw new Error("转期记录不存在");
    if (transfer.status !== "pending") throw new Error("仅 pending 状态可撤销");

    if (transfer.transferKind === "upgrade" && transfer.upgradeOrderId) {
      if (transfer.upgradeOrder?.status !== 0) throw new Error("补差订单已付款，请先走退款流程");
      await tx.order.update({
        where: { id: transfer.upgradeOrderId },
        data: { status: 30, cancelledAt: new Date(), cancelledById: operatorId, cancelReasonCode: "operational_void", cancelReason: "转期撤销" },
      });
    }
    if (transfer.transferKind === "downgrade" && transfer.refundId) {
      const refund = await tx.refund.findUnique({ where: { id: transfer.refundId }, select: { approvalStatus: true } });
      if (!refund) throw new Error("关联退款单不存在");
      if (refund.approvalStatus !== 0) throw new Error("退款单已审批，请联系财务作废");
      await tx.refund.update({
        where: { id: transfer.refundId },
        data: { approvalStatus: 2, approverId: operatorId, approvedAt: new Date(), approveComment: "转期撤销" },
      });
    }
    await tx.periodTransfer.update({ where: { id: transferId }, data: { status: "cancelled" } });
    return { transferId, status: "cancelled" };
  });
}

interface PreviewLike {
  period: { id: string; orderItemId: string; tuition: number; textbookPaid: number };
  target: { season: string; seasonYear: number; classId: string | null };
  refTextbook?: TransferDelta["refTextbook"];
}

/** settle：改 period（season + tuition + textbook） + ClassHour 同步 + 合同处理 */
async function settleTransferInTx(
  tx: TxClient,
  ctx: PreviewLike,
  priceDeltaCents: number,
  operatorId: string | null,
  description: string,
) {
  const periodUpdate: Prisma.OrderItemPeriodUpdateInput = {
    season: ctx.target.season, seasonYear: ctx.target.seasonYear,
    class: ctx.target.classId ? { connect: { id: ctx.target.classId } } : { disconnect: true },
  };
  if (priceDeltaCents !== 0) periodUpdate.tuition = { increment: priceDeltaCents };
  // 教材换货：仅 refTextbook 非空时（calcTransferDelta 已守卫 textbookRevenueRecognized）
  if (ctx.refTextbook) {
    periodUpdate.textbookGoods = ctx.refTextbook.goodsId
      ? { connect: { id: ctx.refTextbook.goodsId } } : { disconnect: true };
    periodUpdate.textbookPaid = ctx.refTextbook.paid;
    periodUpdate.textbookOriginalPrice = ctx.refTextbook.originalPrice;
  }
  await tx.orderItemPeriod.update({ where: { id: ctx.period.id }, data: periodUpdate });

  if (priceDeltaCents !== 0) {
    await syncClassHourForTransfer(tx, ctx.period.orderItemId, priceDeltaCents, ctx.period.id, operatorId, description);
  }
  const ag = await voidAndReplaceAgreementsForPeriod(tx, ctx.period.id);
  // settle 后按时间线重排 DB seqNo（使 DB 与业务序号完全一致，消耗课时/未来报表自然对齐）
  await reseqOrderItemPeriods(tx, ctx.period.orderItemId);
  return {
    voidedAgreementIds: ag.voidedIds as unknown as Prisma.InputJsonValue,
    newAgreementIds: (ag.newId ? [ag.newId] : []) as unknown as Prisma.InputJsonValue,
    pdfPending: ag.pdfPending,
    newAgreementId: ag.newId,
  };
}

/** 激活 pending upgrade（补差订单付款成功 → 财务对账后调用，或订单创建时 upgrade flow） */
export async function activatePendingTransfers(
  tx: TxClient | Prisma.TransactionClient,
  transferIds: string[],
  upgradeOrderId: string,
) {
  if (transferIds.length === 0) return { activated: 0, newAgreementIds: [] as string[] };
  const transfers = await tx.periodTransfer.findMany({
    where: { id: { in: transferIds }, status: "pending" },
    include: {
      fromPeriod: {
        select: {
          id: true, orderItemId: true, consumedHours: true, refundedAt: true,
          season: true, seasonYear: true,
          tuition: true, periodHours: true, textbookGoodsId: true, textbookPaid: true,
          textbookRevenueRecognized: true,
        },
      },
    },
  });
  let activated = 0;
  const newAgIds: string[] = [];
  for (const t of transfers) {
    if (t.fromPeriod.consumedHours > 0) throw new Error("转期源期已消耗课时");
    if (t.fromPeriod.refundedAt) throw new Error("转期源期已退费");
    // 二次算 refTextbook（防 schema 漂移）
    const delta = await calcTransferDelta(tx as PrismaClient, t.fromPeriod, t.toSeason as SeasonCode);
    const settled = await settleTransferInTx(tx as TxClient, {
      period: t.fromPeriod, target: { season: t.toSeason, seasonYear: t.toSeasonYear, classId: t.toClassId },
      refTextbook: delta.refTextbook,
    }, t.priceDeltaCents ?? 0, t.operatorId, `升档补差：${t.fromSeason} → ${t.toSeason}`);
    await tx.periodTransfer.update({
      where: { id: t.id },
      data: {
        status: "active", upgradeOrderId,
        voidedAgreementIds: settled.voidedAgreementIds, newAgreementIds: settled.newAgreementIds,
      },
    });
    if (settled.pdfPending && settled.newAgreementId) newAgIds.push(settled.newAgreementId);
    activated++;
  }
  return { activated, newAgreementIds: newAgIds };
}

/** 完成 downgrade（refund 审批通过后调用） */
export async function completeDowngradeTransfer(refundId: string, approverId: string) {
  const result = await prisma.$transaction(async (tx) => {
    const transfer = await tx.periodTransfer.findFirst({
      where: { refundId, status: "pending" },
      include: {
        fromPeriod: {
          select: {
            id: true, orderItemId: true, consumedHours: true, refundedAt: true,
            season: true, seasonYear: true,
            tuition: true, periodHours: true, textbookGoodsId: true, textbookPaid: true,
            textbookRevenueRecognized: true,
          },
        },
      },
    });
    if (!transfer) throw new Error("未找到关联转期记录或已激活");
    if (transfer.fromPeriod.consumedHours > 0) throw new Error("源期已消耗课时");
    if (transfer.fromPeriod.refundedAt) throw new Error("源期已退费");
    const delta = await calcTransferDelta(tx as PrismaClient, transfer.fromPeriod, transfer.toSeason as SeasonCode);
    const settled = await settleTransferInTx(tx as TxClient, {
      period: transfer.fromPeriod,
      target: { season: transfer.toSeason, seasonYear: transfer.toSeasonYear, classId: transfer.toClassId },
      refTextbook: delta.refTextbook,
    }, transfer.priceDeltaCents ?? 0, approverId, `降档退差：${transfer.fromSeason} → ${transfer.toSeason}`);
    await tx.periodTransfer.update({
      where: { id: transfer.id },
      data: {
        status: "active",
        voidedAgreementIds: settled.voidedAgreementIds, newAgreementIds: settled.newAgreementIds,
      },
    });
    return { transferId: transfer.id, status: "active" as const, newAgreementId: settled.newAgreementId, pdfPending: settled.pdfPending };
  });
  if (result.pdfPending && result.newAgreementId) {
    triggerAgreementPdfGenerationAsync([result.newAgreementId]);
  }
  return { transferId: result.transferId, status: result.status };
}

/**
 * 一次性数据迁移：把所有有转期记录（status=active）的 OrderItem 全部按时间线重排 seqNo
 * - 找出所有 OrderItemPeriod 关联有 active PeriodTransfer 的 OrderItem
 * - 每个 OrderItem 调用 reseqOrderItemPeriods
 * - 返回 { reseqOrderItems, totalPeriodsReseq }
 */
export async function reseqAllTransferredOrderItems() {
  // 找所有 active 转期对应的 OrderItem（去重）
  const transferredPeriods = await prisma.periodTransfer.findMany({
    where: { status: "active" },
    select: { fromPeriod: { select: { orderItemId: true } } },
  });
  const orderItemIds = new Set<string>();
  for (const t of transferredPeriods) {
    if (t.fromPeriod?.orderItemId) orderItemIds.add(t.fromPeriod.orderItemId);
  }
  if (orderItemIds.size === 0) {
    return { reseqOrderItems: 0, totalPeriodsReseq: 0 };
  }
  let totalPeriodsReseq = 0;
  let reseqOrderItems = 0;
  for (const orderItemId of orderItemIds) {
    const r = await prisma.$transaction(async (tx) => {
      return reseqOrderItemPeriods(tx, orderItemId);
    });
    if (r.reseqCount > 0) {
      reseqOrderItems++;
      totalPeriodsReseq += r.reseqCount;
    }
  }
  return { reseqOrderItems, totalPeriodsReseq, scannedOrderItems: orderItemIds.size };
}

/**
 * 一次性修复孤儿 pending：补差订单已对账（status=10）但 PeriodTransfer 仍 pending 的数据
 * 场景：v2.1 早期 reviewOfflinePayment 缺少激活 hook，导致这部分数据卡住
 * - 找 status=pending + transferKind=upgrade + upgradeOrder.status=10 的转期
 * - 按 orderId 分组调 activatePendingTransfers
 * - 事务外触发 PDF 生成
 */
export async function repairOrphanPendingTransfers(operatorId: string) {
  const orphans = await prisma.periodTransfer.findMany({
    where: {
      status: "pending",
      transferKind: "upgrade",
      upgradeOrderId: { not: null },
      upgradeOrder: { status: 10 },
    },
    select: { id: true, upgradeOrderId: true },
  });
  if (orphans.length === 0) return { repaired: 0, orphanIds: [] };

  const byOrder = new Map<string, string[]>();
  for (const o of orphans) {
    if (!o.upgradeOrderId) continue;
    const list = byOrder.get(o.upgradeOrderId) ?? [];
    list.push(o.id);
    byOrder.set(o.upgradeOrderId, list);
  }

  let repaired = 0;
  const allPdfIds: string[] = [];
  const repairedIds: string[] = [];
  for (const [orderId, transferIds] of byOrder) {
    const r = await prisma.$transaction(async (tx) => {
      return activatePendingTransfers(tx, transferIds, orderId);
    });
    repaired += r.activated;
    allPdfIds.push(...r.newAgreementIds);
    repairedIds.push(...transferIds);
    void operatorId; // 仅审计标记，service 内 settle 时已用 transfer.operatorId
  }
  if (allPdfIds.length > 0) {
    triggerAgreementPdfGenerationAsync(allPdfIds);
  }
  return { repaired, orphanIds: repairedIds, pdfsTriggered: allPdfIds.length };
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
