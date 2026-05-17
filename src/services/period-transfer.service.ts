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
import { detachStudentFromClassIfNoActivePeriod } from "@/lib/class-student-helpers";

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

/** 预检：返回转期类型 + 学费/教材差价 + 源期快照 + 拆期模式（whole / partial） */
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
  if (period.refundedAt) throw new Error("已退费的期不可转");
  if (period.season == null || period.seasonYear == null) {
    throw new Error("不分季节（rolling）的期次不支持换季转期，仅可手动改班");
  }
  // Phase 7：consumedHours > 0 时进入 partial 拆期模式，不再硬拒绝
  const splitMode: "whole" | "partial" = period.consumedHours > 0 ? "partial" : "whole";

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

  if (splitMode === "whole") {
    // 旧路径：整期转期
    const delta: TransferDelta = kind === "same"
      ? { tuitionDeltaCents: 0, textbookDeltaCents: 0, totalDeltaCents: 0, refTextbook: null }
      : await calcTransferDelta(prisma, period, req.toSeason);

    return {
      kind,
      splitMode,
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
        consumedHours: period.consumedHours,
        textbookPaid: period.textbookPaid,
      },
      target: { season: req.toSeason, seasonYear: req.toSeasonYear, classId: req.toClassId ?? null },
      refTextbook: delta.refTextbook,
      partial: null,
    };
  }

  // Phase 7 拆期路径：consumedHours > 0
  // 必须找到同 OrderItem 下的 toSeason 期作 ref（仅完整四季 SKU 支持）
  // 守卫：ref 必须是"完整未动过"的期 — 排除已退 (refundedAt) 和已拆 (splitFromTransferAt)
  // 否则用已缩水的 tuition/periodHours 作 ref 会算错满期金额（典型陷阱）
  const refPeriod = await prisma.orderItemPeriod.findFirst({
    where: {
      orderItemId: period.orderItem.id,
      season: req.toSeason,
      id: { not: period.id },
      refundedAt: null,
      splitFromTransferAt: null,
    },
    orderBy: { seqNo: "asc" },
    select: {
      periodHours: true, tuition: true, tuitionOriginal: true,
      textbookGoodsId: true, textbookPaid: true, textbookOriginalPrice: true,
    },
  });
  if (!refPeriod || refPeriod.periodHours <= 0) {
    throw new Error(`订单内未找到完整未动的 ${req.toSeason} 期作差价参考（已退/已拆的期不能作 ref）。仅含完整四季 SKU 的订单支持已消耗课时的拆期转期。`);
  }

  // 同教材强制（partial 模式下原期 textbookRevenueRecognized=true，无法换货）
  const textbookChanged = (period.textbookGoodsId ?? null) !== (refPeriod.textbookGoodsId ?? null);
  if (textbookChanged && period.textbookRevenueRecognized) {
    throw new Error("该期教材已确认收入，无法换教材。请联系运营走教材退换流程");
  }

  const originPeriodHours = period.periodHours;
  const consumedHours = period.consumedHours;
  const remainsHours = originPeriodHours - consumedHours;
  // 留原期学费（按已消耗占比） + 迁移到新期的学费（互补）
  const keptTuition = originPeriodHours > 0
    ? Math.floor((period.tuition * consumedHours) / originPeriodHours)
    : 0;
  const transferredTuition = period.tuition - keptTuition;
  // 新期满期学费 = ref 满期金额
  const newPeriodTuition = refPeriod.tuition;
  const newPeriodHours = refPeriod.periodHours;
  // 学费差价 = 新期所需 - 已迁移过来
  const tuitionDeltaCents = newPeriodTuition - transferredTuition;
  // 教材：partial 同教材沿用（原教材留原期，新期 textbookPaid=0）
  const textbookDeltaCents = 0;
  const totalDeltaCents = tuitionDeltaCents + textbookDeltaCents;

  // partial 模式下按 totalDeltaCents 符号决定结算路径（与 kind 解耦）
  const settlementKind: TransferKind = totalDeltaCents > 0 ? "upgrade" : totalDeltaCents < 0 ? "downgrade" : "same";

  return {
    kind,
    splitMode,
    priceDeltaCents: totalDeltaCents,
    tuitionDeltaCents,
    textbookDeltaCents,
    needsUpgradeOrder: settlementKind === "upgrade",
    needsDowngradeRefund: settlementKind === "downgrade",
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
      consumedHours: period.consumedHours,
      textbookPaid: period.textbookPaid,
    },
    target: { season: req.toSeason, seasonYear: req.toSeasonYear, classId: req.toClassId ?? null },
    refTextbook: null, // partial 模式不换教材
    partial: {
      consumedHours,
      remainsHours,
      keptTuition,
      transferredTuition,
      newPeriodTuition,
      newPeriodHours,
      settlementKind,
    },
  };
}

const SEASON_TAG_CN: Record<SeasonCode, string> = { spring: "春", summer: "暑", autumn: "秋", winter: "寒" };

/** 创建升档补差 fake 订单（whole/partial 共用；fake item: 无 courseId/skuId/goodsId → ClassHour 不生成） */
async function createUpgradeOrder(
  tx: TxClient,
  preview: { period: { id: string; studentId: string; campusId: string; sellerId: string | null }; priceDeltaCents: number },
  seasonTag: string,
) {
  return tx.order.create({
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
}

/** 创建降档退差 Refund(refundType=4)（whole/partial 共用，plan 由调用方提供） */
async function createDowngradeRefund(
  tx: TxClient,
  preview: { period: { orderId: string; courseId: string | null }; priceDeltaCents: number },
  plan: Prisma.InputJsonValue,
  reason: string,
  operatorId: string | undefined,
) {
  const orderInfo = await tx.order.findUnique({
    where: { id: preview.period.orderId },
    select: { studentId: true, campusId: true, payment: { select: { id: true } } },
  });
  if (!orderInfo) throw new Error("订单不存在");
  return tx.refund.create({
    data: {
      no: genNo("R"), refundType: 4,
      studentId: orderInfo.studentId, courseId: preview.period.courseId, campusId: orderInfo.campusId,
      paymentId: orderInfo.payment?.id ?? null,
      plan,
      refundPrice: -preview.priceDeltaCents,
      reason,
      approvalStatus: 0, operatorId, status: 0,
    },
  });
}

/**
 * 执行转期：分两条主线
 * - whole（未消耗）：v2.0~v2.3 旧路径，按 kind 分 same/upgrade/downgrade
 * - partial（已消耗，Phase 7）：拆期补满，按 priceDeltaCents 符号决定结算（与 kind 解耦）
 */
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
      splitMode: preview.splitMode,
      consumedHoursAtSplit: preview.splitMode === "partial" ? preview.period.consumedHours : null,
      operatorId: req.operatorId,
      note: req.note,
    };

    // ============ whole 模式（v2.0~v2.3 旧路径）============
    if (preview.splitMode === "whole") {
      if (preview.kind === "same") {
        const settled = await settleTransferInTx(tx, preview, 0, req.operatorId ?? null,
          `同档转期：${preview.period.season}${preview.period.seasonYear} → ${preview.target.season}${preview.target.seasonYear}`,
          "whole");
        const transfer = await tx.periodTransfer.create({
          data: {
            ...baseTransferData, status: "active",
            voidedAgreementIds: settled.voidedAgreementIds, newAgreementIds: settled.newAgreementIds,
          },
        });
        return { kind: preview.kind, splitMode: "whole" as const, status: "active" as const, transfer, priceDeltaCents: 0, newAgreementIds: settled.newAgreementIds, pdfPending: settled.pdfPending };
      }

      if (preview.kind === "upgrade") {
        const seasonTag = `转期补差: ${preview.period.seasonYear}${SEASON_TAG_CN[preview.period.season as SeasonCode]} → ${preview.target.seasonYear}${SEASON_TAG_CN[preview.target.season as SeasonCode]}`;
        const order = await createUpgradeOrder(tx, preview, seasonTag);
        const transfer = await tx.periodTransfer.create({
          data: { ...baseTransferData, status: "pending", upgradeOrderId: order.id },
        });
        return { kind: preview.kind, splitMode: "whole" as const, status: "pending" as const, transfer, priceDeltaCents: preview.priceDeltaCents, upgradeOrder: order };
      }

      // whole downgrade：创建 Refund(refundType=4)
      const refund = await createDowngradeRefund(tx, preview, {
        source: "period_transfer",
        splitMode: "whole",
        fromPeriodId: preview.period.id,
        fromSeason: preview.period.season, fromSeasonYear: preview.period.seasonYear,
        toSeason: preview.target.season, toSeasonYear: preview.target.seasonYear,
        periodHours: preview.period.periodHours,
        tuitionDeltaCents: preview.tuitionDeltaCents,
        textbookDeltaCents: preview.textbookDeltaCents,
      }, req.note ?? `转期退差：${preview.period.season} → ${preview.target.season}`, req.operatorId);
      const transfer = await tx.periodTransfer.create({
        data: { ...baseTransferData, status: "pending", refundId: refund.id },
      });
      return { kind: preview.kind, splitMode: "whole" as const, status: "pending" as const, transfer, priceDeltaCents: preview.priceDeltaCents, refundId: refund.id };
    }

    // ============ partial 模式（Phase 7 拆期路径）============
    if (!preview.partial) throw new Error("内部错误：partial 模式缺少 partial 数据");
    const settlementKind = preview.partial.settlementKind;

    if (settlementKind === "same") {
      // partial 模式下补差为 0（极少见），立即生效
      const settled = await settleTransferInTx(tx, preview, 0, req.operatorId ?? null,
        `拆期转期（差价 0）：${preview.period.season}${preview.period.seasonYear} → ${preview.target.season}${preview.target.seasonYear}`,
        "partial");
      const transfer = await tx.periodTransfer.create({
        data: {
          ...baseTransferData, status: "active",
          voidedAgreementIds: settled.voidedAgreementIds, newAgreementIds: settled.newAgreementIds,
          newPeriodId: settled.newPeriodId,
        },
      });
      return { kind: preview.kind, splitMode: "partial" as const, status: "active" as const, transfer, priceDeltaCents: 0, newAgreementIds: settled.newAgreementIds, pdfPending: settled.pdfPending };
    }

    if (settlementKind === "upgrade") {
      const seasonTag = `拆期转期补差: ${preview.period.seasonYear}${SEASON_TAG_CN[preview.period.season as SeasonCode]}(剩${preview.partial.remainsHours}节) → ${preview.target.seasonYear}${SEASON_TAG_CN[preview.target.season as SeasonCode]}(满${preview.partial.newPeriodHours}节)`;
      const order = await createUpgradeOrder(tx, preview, seasonTag);
      const transfer = await tx.periodTransfer.create({
        data: { ...baseTransferData, status: "pending", upgradeOrderId: order.id },
      });
      return { kind: preview.kind, splitMode: "partial" as const, status: "pending" as const, transfer, priceDeltaCents: preview.priceDeltaCents, upgradeOrder: order };
    }

    // partial downgrade
    const refund = await createDowngradeRefund(tx, preview, {
      source: "period_transfer",
      splitMode: "partial",
      fromPeriodId: preview.period.id,
      fromSeason: preview.period.season, fromSeasonYear: preview.period.seasonYear,
      toSeason: preview.target.season, toSeasonYear: preview.target.seasonYear,
      consumedHours: preview.partial.consumedHours,
      remainsHours: preview.partial.remainsHours,
      keptTuition: preview.partial.keptTuition,
      transferredTuition: preview.partial.transferredTuition,
      newPeriodTuition: preview.partial.newPeriodTuition,
      newPeriodHours: preview.partial.newPeriodHours,
      tuitionDeltaCents: preview.tuitionDeltaCents,
      textbookDeltaCents: preview.textbookDeltaCents,
    }, req.note ?? `拆期转期退差：${preview.period.season} → ${preview.target.season}`, req.operatorId);
    const transfer = await tx.periodTransfer.create({
      data: { ...baseTransferData, status: "pending", refundId: refund.id },
    });
    return { kind: preview.kind, splitMode: "partial" as const, status: "pending" as const, transfer, priceDeltaCents: preview.priceDeltaCents, refundId: refund.id };
  });

  // 事务外 fire-and-forget 触发新合同 PDF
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
  period: {
    id: string; orderItemId: string; tuition: number; textbookPaid: number;
    studentId?: string; classId?: string | null;
    season?: string | null; seasonYear?: number | null; consumedHours?: number;
  };
  target: { season: string; seasonYear: number; classId: string | null };
  refTextbook?: TransferDelta["refTextbook"];
  partial?: {
    consumedHours: number;
    remainsHours: number;
    keptTuition: number;
    transferredTuition: number;
    newPeriodTuition: number;
    newPeriodHours: number;
  } | null;
}

/**
 * settle：whole 模式改原期 / partial 模式拆期 + ClassHour 同步 + 合同处理 + （partial）退原班
 */
async function settleTransferInTx(
  tx: TxClient,
  ctx: PreviewLike,
  priceDeltaCents: number,
  operatorId: string | null,
  description: string,
  splitMode: "whole" | "partial" = "whole",
) {
  // ============ whole 模式（v2.0~v2.3 旧路径）============
  if (splitMode === "whole") {
    const periodUpdate: Prisma.OrderItemPeriodUpdateInput = {
      season: ctx.target.season, seasonYear: ctx.target.seasonYear,
      class: ctx.target.classId ? { connect: { id: ctx.target.classId } } : { disconnect: true },
    };
    if (priceDeltaCents !== 0) periodUpdate.tuition = { increment: priceDeltaCents };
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
    await reseqOrderItemPeriods(tx, ctx.period.orderItemId);
    return {
      voidedAgreementIds: ag.voidedIds as unknown as Prisma.InputJsonValue,
      newAgreementIds: (ag.newId ? [ag.newId] : []) as unknown as Prisma.InputJsonValue,
      pdfPending: ag.pdfPending,
      newAgreementId: ag.newId,
      newPeriodId: null as string | null,
    };
  }

  // ============ partial 模式（Phase 7 拆期路径）============
  if (!ctx.partial) throw new Error("内部错误：partial settle 缺少 partial 数据");
  const {
    consumedHours, remainsHours,
    keptTuition, newPeriodTuition, newPeriodHours,
  } = ctx.partial;

  // 1. 查源期完整数据 + 当前 originPeriodHours / classId / studentId（防 stale）
  const fromPeriod = await tx.orderItemPeriod.findUnique({
    where: { id: ctx.period.id },
    select: {
      orderItemId: true, periodHours: true, tuition: true, tuitionOriginal: true,
      classId: true, textbookGoodsId: true, textbookOriginalPrice: true,
      orderItem: { select: { order: { select: { studentId: true } } } },
    },
  });
  if (!fromPeriod) throw new Error("源期不存在");
  const originPeriodHours = fromPeriod.periodHours;
  const studentId = fromPeriod.orderItem.order.studentId;
  const originalClassId = fromPeriod.classId;

  // 2. 缩水原期：periodHours 缩到 consumedHours，tuition 缩到已消耗对应金额，classId 置 null
  const tuitionOriginalAfter = originPeriodHours > 0
    ? Math.floor((fromPeriod.tuitionOriginal * consumedHours) / originPeriodHours)
    : 0;
  await tx.orderItemPeriod.update({
    where: { id: ctx.period.id },
    data: {
      originPeriodHours,
      periodHours: consumedHours,
      tuition: keptTuition,
      tuitionOriginal: tuitionOriginalAfter,
      tuitionDiscount: Math.max(0, tuitionOriginalAfter - keptTuition),
      class: { disconnect: true },
      splitFromTransferAt: new Date(),
      // 教材保留原期不动（partial 模式必然 textbookRevenueRecognized=true）
    },
  });

  // 3. 退原班（如有）
  if (originalClassId && studentId) {
    await detachStudentFromClassIfNoActivePeriod(tx, originalClassId, studentId, ctx.period.id);
  }

  // 4. 新建"补满期"：满 newPeriodHours，承载 transferred + 补差
  // seqNo 用临时大号（避免 unique 冲突），之后 reseqOrderItemPeriods 重排
  const tempSeqNo = await getMaxSeqNoForOrderItem(tx, fromPeriod.orderItemId) + 1000;
  const newPeriod = await tx.orderItemPeriod.create({
    data: {
      orderItemId: fromPeriod.orderItemId,
      seqNo: tempSeqNo,
      season: ctx.target.season,
      seasonYear: ctx.target.seasonYear,
      periodHours: newPeriodHours,
      tuition: newPeriodTuition,
      tuitionOriginal: newPeriodTuition,
      tuitionDiscount: 0,
      textbookGoodsId: fromPeriod.textbookGoodsId, // 同教材沿用
      textbookOriginalPrice: fromPeriod.textbookOriginalPrice,
      textbookPaid: 0, // 同教材沿用，无额外教材费
      textbookRevenueRecognized: false,
      consumedHours: 0,
      classId: ctx.target.classId ?? null,
      transferredFromPeriodId: ctx.period.id,
    },
    select: { id: true, seqNo: true },
  });

  // 5. ClassHour 同步：净 hours 变化 = newPeriodHours - remainsHours；净 tuition 变化 = priceDeltaCents
  const hoursDelta = newPeriodHours - remainsHours;
  await syncClassHourForTransfer(tx, fromPeriod.orderItemId, priceDeltaCents, ctx.period.id, operatorId, description, hoursDelta);

  // 6. 合同处理：作废原期旧合同 + 给新期生成合同（沿用 snapshot + signature）
  const oldAgreements = await tx.agreement.findMany({
    where: { orderItemPeriodId: ctx.period.id, status: { in: [0, 1] } },
    orderBy: { sequenceNo: "desc" },
  });
  const voidedIds = oldAgreements.map((a) => a.id);
  if (voidedIds.length > 0) {
    await tx.agreement.updateMany({
      where: { id: { in: voidedIds } },
      data: { status: 2 },
    });
  }
  const snapshot = oldAgreements[0];
  const reuseSignature = snapshot?.status === 1
    && snapshot.signatureUrl != null
    && snapshot.signatureUrl !== ""
    && !snapshot.signatureUrl.startsWith("pending://");

  let newAgreementId: string | null = null;
  let pdfPending = false;
  if (snapshot) {
    const { generateAgreementNo } = await import("@/lib/period-transfer-helpers");
    const SEASON_TAG: Record<SeasonCode, string> = { spring: "春", summer: "暑", autumn: "秋", winter: "寒" };
    const seasonLabel = SEASON_TAG[ctx.target.season as SeasonCode] ?? "";
    const seasonTag = `${ctx.target.seasonYear}${seasonLabel}`;
    const newAg = await tx.agreement.create({
      data: {
        orderId: snapshot.orderId,
        orderItemId: snapshot.orderItemId,
        orderItemPeriodId: newPeriod.id,
        agreementNo: generateAgreementNo(),
        sequenceNo: snapshot.sequenceNo + 1,
        status: reuseSignature ? 1 : 0,
        studentName: snapshot.studentName,
        studentGender: snapshot.studentGender,
        studentBirthday: snapshot.studentBirthday,
        studentGrade: snapshot.studentGrade,
        studentSchool: snapshot.studentSchool,
        parentName: snapshot.parentName,
        parentIdNo: snapshot.parentIdNo,
        parentMobile: snapshot.parentMobile,
        parentAddress: snapshot.parentAddress,
        parentRelation: snapshot.parentRelation,
        courseName: snapshot.courseName,
        seasonTag,
        totalPeriod: newPeriodHours,
        totalAmount: newPeriodTuition,
        materialFee: 0,
        signatureUrl: reuseSignature ? snapshot.signatureUrl : null,
        signedAt: reuseSignature ? snapshot.signedAt : null,
      },
      select: { id: true },
    });
    newAgreementId = newAg.id;
    pdfPending = reuseSignature;
  }

  // 7. reseq seqNo
  await reseqOrderItemPeriods(tx, fromPeriod.orderItemId);

  return {
    voidedAgreementIds: voidedIds as unknown as Prisma.InputJsonValue,
    newAgreementIds: (newAgreementId ? [newAgreementId] : []) as unknown as Prisma.InputJsonValue,
    pdfPending,
    newAgreementId,
    newPeriodId: newPeriod.id,
  };
}

/** 取 OrderItem 下当前最大 seqNo（用于新建期取临时值） */
async function getMaxSeqNoForOrderItem(tx: TxClient, orderItemId: string): Promise<number> {
  const row = await tx.orderItemPeriod.findFirst({
    where: { orderItemId },
    orderBy: { seqNo: "desc" },
    select: { seqNo: true },
  });
  return row?.seqNo ?? 0;
}

/**
 * 通用激活 hook：检测某订单是否为补差订单（含 pending PeriodTransfer.upgradeOrderId=orderId），有则激活全部
 *
 * 调用时机（事务内）：
 *  - Order.status 0→5（支付即激活，v3.7.1 lessons #135 一致性修复）：
 *    createOfflinePayment / handleWechatNotify / handleAlipayNotify / simulatePaymentSuccess
 *  - Order.status 5→10（财务对账通过，保留作幂等兜底）：
 *    reviewOfflinePayment / reapproveReconcileAnomaly
 *
 * 幂等性：pending → active 后再调用不做事（activatePendingTransfers 内 where status='pending' 过滤）
 * 返回 newAgreementIds 给调用方在事务外 fire-and-forget 触发 PDF
 */
export async function tryActivateTransfersForOrder(
  tx: TxClient | Prisma.TransactionClient,
  orderId: string,
): Promise<{ activated: number; newAgreementIds: string[] }> {
  const pending = await tx.periodTransfer.findMany({
    where: { upgradeOrderId: orderId, status: "pending" },
    select: { id: true },
  });
  if (pending.length === 0) return { activated: 0, newAgreementIds: [] };
  return activatePendingTransfers(tx, pending.map((t) => t.id), orderId);
}

/**
 * 激活 pending upgrade（补差订单付款成功后调用，或订单创建时 upgrade flow）
 * 兼容 whole 模式（v2.0~v2.3）和 partial 模式（Phase 7 拆期）
 */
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
          season: true, seasonYear: true, classId: true,
          tuition: true, tuitionOriginal: true, periodHours: true,
          textbookGoodsId: true, textbookPaid: true, textbookOriginalPrice: true,
          textbookRevenueRecognized: true,
          orderItem: { select: { order: { select: { studentId: true } } } },
        },
      },
    },
  });
  let activated = 0;
  const newAgIds: string[] = [];
  for (const t of transfers) {
    if (t.fromPeriod.refundedAt) throw new Error("转期源期已退费");

    const isPartial = t.splitMode === "partial";
    // 并发安全：partial 模式校验 consumedHours 未变（snapshot vs 当前）
    if (isPartial) {
      if (t.consumedHoursAtSplit !== null && t.fromPeriod.consumedHours !== t.consumedHoursAtSplit) {
        throw new Error(`partial 转期源期消耗课时已变化（pending ${t.consumedHoursAtSplit} → 当前 ${t.fromPeriod.consumedHours}），请撤销重提`);
      }
    } else {
      if (t.fromPeriod.consumedHours > 0) throw new Error("whole 模式源期已消耗课时");
    }

    let partial: PreviewLike["partial"] = null;
    let refTextbook: TransferDelta["refTextbook"] = null;
    if (isPartial) {
      const refPeriod = await tx.orderItemPeriod.findFirst({
        where: {
          orderItemId: t.fromPeriod.orderItemId, season: t.toSeason, id: { not: t.fromPeriod.id },
          refundedAt: null, splitFromTransferAt: null,
        },
        orderBy: { seqNo: "asc" },
        select: { periodHours: true, tuition: true, textbookGoodsId: true, textbookPaid: true, textbookOriginalPrice: true },
      });
      if (!refPeriod) throw new Error("partial 转期目标季节完整参考期消失（已退/已拆的期不能作 ref）");
      const consumedHours = t.fromPeriod.consumedHours;
      const remainsHours = t.fromPeriod.periodHours - consumedHours;
      const keptTuition = t.fromPeriod.periodHours > 0
        ? Math.floor((t.fromPeriod.tuition * consumedHours) / t.fromPeriod.periodHours)
        : 0;
      const transferredTuition = t.fromPeriod.tuition - keptTuition;
      partial = {
        consumedHours, remainsHours, keptTuition, transferredTuition,
        newPeriodTuition: refPeriod.tuition, newPeriodHours: refPeriod.periodHours,
      };
    } else {
      const delta = await calcTransferDelta(tx as PrismaClient, t.fromPeriod, t.toSeason as SeasonCode);
      refTextbook = delta.refTextbook;
    }

    const settled = await settleTransferInTx(
      tx as TxClient,
      {
        period: { ...t.fromPeriod, studentId: t.fromPeriod.orderItem.order.studentId },
        target: { season: t.toSeason, seasonYear: t.toSeasonYear, classId: t.toClassId },
        refTextbook, partial,
      },
      t.priceDeltaCents ?? 0,
      t.operatorId,
      `${isPartial ? "拆期" : ""}升档补差：${t.fromSeason} → ${t.toSeason}`,
      isPartial ? "partial" : "whole",
    );
    await tx.periodTransfer.update({
      where: { id: t.id },
      data: {
        status: "active", upgradeOrderId,
        voidedAgreementIds: settled.voidedAgreementIds, newAgreementIds: settled.newAgreementIds,
        ...(settled.newPeriodId ? { newPeriodId: settled.newPeriodId } : {}),
      },
    });
    if (settled.pdfPending && settled.newAgreementId) newAgIds.push(settled.newAgreementId);
    activated++;
  }
  return { activated, newAgreementIds: newAgIds };
}

/**
 * 完成 downgrade（refund 审批通过后调用）
 * 兼容 whole 模式（v2.0~v2.3）和 partial 模式（Phase 7 拆期）
 */
export async function completeDowngradeTransfer(refundId: string, approverId: string) {
  const result = await prisma.$transaction(async (tx) => {
    const transfer = await tx.periodTransfer.findFirst({
      where: { refundId, status: "pending" },
      include: {
        fromPeriod: {
          select: {
            id: true, orderItemId: true, consumedHours: true, refundedAt: true,
            season: true, seasonYear: true, classId: true,
            tuition: true, tuitionOriginal: true, periodHours: true,
            textbookGoodsId: true, textbookPaid: true, textbookOriginalPrice: true,
            textbookRevenueRecognized: true,
            orderItem: { select: { order: { select: { studentId: true } } } },
          },
        },
      },
    });
    if (!transfer) throw new Error("未找到关联转期记录或已激活");
    if (transfer.fromPeriod.refundedAt) throw new Error("源期已退费");

    const isPartial = transfer.splitMode === "partial";
    if (isPartial) {
      if (transfer.consumedHoursAtSplit !== null && transfer.fromPeriod.consumedHours !== transfer.consumedHoursAtSplit) {
        throw new Error(`partial 转期源期消耗课时已变化，请撤销重提`);
      }
    } else {
      if (transfer.fromPeriod.consumedHours > 0) throw new Error("whole 模式源期已消耗课时");
    }

    let partial: PreviewLike["partial"] = null;
    let refTextbook: TransferDelta["refTextbook"] = null;
    if (isPartial) {
      const refPeriod = await tx.orderItemPeriod.findFirst({
        where: {
          orderItemId: transfer.fromPeriod.orderItemId, season: transfer.toSeason, id: { not: transfer.fromPeriod.id },
          refundedAt: null, splitFromTransferAt: null,
        },
        orderBy: { seqNo: "asc" },
        select: { periodHours: true, tuition: true, textbookGoodsId: true, textbookPaid: true, textbookOriginalPrice: true },
      });
      if (!refPeriod) throw new Error("partial 转期目标季节完整参考期消失（已退/已拆的期不能作 ref）");
      const consumedHours = transfer.fromPeriod.consumedHours;
      const remainsHours = transfer.fromPeriod.periodHours - consumedHours;
      const keptTuition = transfer.fromPeriod.periodHours > 0
        ? Math.floor((transfer.fromPeriod.tuition * consumedHours) / transfer.fromPeriod.periodHours)
        : 0;
      const transferredTuition = transfer.fromPeriod.tuition - keptTuition;
      partial = {
        consumedHours, remainsHours, keptTuition, transferredTuition,
        newPeriodTuition: refPeriod.tuition, newPeriodHours: refPeriod.periodHours,
      };
    } else {
      const delta = await calcTransferDelta(tx as PrismaClient, transfer.fromPeriod, transfer.toSeason as SeasonCode);
      refTextbook = delta.refTextbook;
    }

    const settled = await settleTransferInTx(
      tx as TxClient,
      {
        period: { ...transfer.fromPeriod, studentId: transfer.fromPeriod.orderItem.order.studentId },
        target: { season: transfer.toSeason, seasonYear: transfer.toSeasonYear, classId: transfer.toClassId },
        refTextbook, partial,
      },
      transfer.priceDeltaCents ?? 0,
      approverId,
      `${isPartial ? "拆期" : ""}降档退差：${transfer.fromSeason} → ${transfer.toSeason}`,
      isPartial ? "partial" : "whole",
    );
    await tx.periodTransfer.update({
      where: { id: transfer.id },
      data: {
        status: "active",
        voidedAgreementIds: settled.voidedAgreementIds, newAgreementIds: settled.newAgreementIds,
        ...(settled.newPeriodId ? { newPeriodId: settled.newPeriodId } : {}),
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
