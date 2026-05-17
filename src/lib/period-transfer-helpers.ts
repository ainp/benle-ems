/**
 * 转期辅助：差价计算（学费+教材）+ 合同作废重签 + ClassHour 同步
 *
 * 差价口径（用户决策 2026-05-07）：订单实付派
 *   学费差 = (toTuition/toHours - fromTuition/fromHours) × period.periodHours
 *   教材差 = ref.textbookPaid - period.textbookPaid（仅 textbookGoodsId 不同时才计；相同时 0）
 *   总差价 = 学费差 + 教材差
 *
 * 守卫：textbookRevenueRecognized=true 的期不可改教材（已确认收入）
 */
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import type { SeasonCode } from "./season";

type Tx = Prisma.TransactionClient | PrismaClient;

const SEASON_TIER: Record<SeasonCode, "standard" | "intensive"> = {
  spring: "standard",
  autumn: "standard",
  summer: "intensive",
  winter: "intensive",
};

export type TransferKind = "same" | "downgrade" | "upgrade";

export function classifyTransfer(from: SeasonCode, to: SeasonCode): TransferKind {
  const fromTier = SEASON_TIER[from];
  const toTier = SEASON_TIER[to];
  if (fromTier === toTier) return "same";
  if (fromTier === "standard" && toTier === "intensive") return "downgrade";
  return "upgrade";
}

/**
 * partial 拆期转期金额公式（纯函数，可单元测试）
 *
 * 输入：源期 (periodHours, consumedHours, tuition) + 目标参考期 (periodHours, tuition)
 * 输出：留原期/迁移/新期/补差 4 个金额
 *
 * 公式：
 *   keptTuition       = floor(fromTuition × consumedHours / fromPeriodHours)
 *   transferredTuition = fromTuition - keptTuition
 *   newPeriodTuition  = refTuition（满期金额）
 *   delta             = newPeriodTuition - transferredTuition
 *
 * 不变式：keptTuition + transferredTuition === fromTuition（精度保证）
 */
export interface PartialTransferAmounts {
  consumedHours: number;
  remainsHours: number;
  keptTuition: number;
  transferredTuition: number;
  newPeriodTuition: number;
  newPeriodHours: number;
  tuitionDeltaCents: number;
  settlementKind: TransferKind; // 按 delta 符号判定（partial 模式与 archetype kind 解耦）
}

export function calcPartialTransferAmounts(
  fromPeriod: { periodHours: number; consumedHours: number; tuition: number },
  refPeriod: { periodHours: number; tuition: number },
): PartialTransferAmounts {
  if (fromPeriod.periodHours <= 0) {
    throw new Error("fromPeriod.periodHours 必须 > 0");
  }
  if (fromPeriod.consumedHours < 0 || fromPeriod.consumedHours > fromPeriod.periodHours) {
    throw new Error(`consumedHours 越界：${fromPeriod.consumedHours} 不在 [0, ${fromPeriod.periodHours}]`);
  }
  if (refPeriod.periodHours <= 0) {
    throw new Error("refPeriod.periodHours 必须 > 0");
  }
  const consumedHours = fromPeriod.consumedHours;
  const remainsHours = fromPeriod.periodHours - consumedHours;
  const keptTuition = Math.floor((fromPeriod.tuition * consumedHours) / fromPeriod.periodHours);
  const transferredTuition = fromPeriod.tuition - keptTuition;
  const newPeriodTuition = refPeriod.tuition;
  const newPeriodHours = refPeriod.periodHours;
  const tuitionDeltaCents = newPeriodTuition - transferredTuition;
  const settlementKind: TransferKind =
    tuitionDeltaCents > 0 ? "upgrade" : tuitionDeltaCents < 0 ? "downgrade" : "same";

  return {
    consumedHours, remainsHours,
    keptTuition, transferredTuition,
    newPeriodTuition, newPeriodHours,
    tuitionDeltaCents, settlementKind,
  };
}

export interface TransferDelta {
  tuitionDeltaCents: number;
  textbookDeltaCents: number;
  totalDeltaCents: number;
  refTextbook: {
    goodsId: string | null;
    paid: number;
    originalPrice: number;
  } | null; // settle 时用于更新 period 的教材字段；null 表示沿用
}

/**
 * 计算转期差价（学费 + 教材）
 * - 同档（春↔秋 / 寒↔暑）：tuition 差为 0，教材按 ref 期判断
 * - 跨档：必须找到同 OrderItem 内的 toSeason 期作 ref
 */
export async function calcTransferDelta(
  tx: Tx,
  fromPeriod: {
    id: string; orderItemId: string;
    tuition: number; periodHours: number;
    textbookGoodsId: string | null; textbookPaid: number;
    textbookRevenueRecognized: boolean;
  },
  toSeason: SeasonCode,
): Promise<TransferDelta> {
  if (fromPeriod.periodHours <= 0) {
    return { tuitionDeltaCents: 0, textbookDeltaCents: 0, totalDeltaCents: 0, refTextbook: null };
  }
  const refPeriod = await tx.orderItemPeriod.findFirst({
    where: {
      orderItemId: fromPeriod.orderItemId,
      season: toSeason,
      id: { not: fromPeriod.id },
    },
    orderBy: { seqNo: "asc" },
    select: {
      tuition: true, periodHours: true,
      textbookGoodsId: true, textbookPaid: true, textbookOriginalPrice: true,
    },
  });
  if (!refPeriod || refPeriod.periodHours <= 0) {
    throw new Error(`订单内未找到 ${toSeason} 期作差价参考。仅含完整四季 SKU 的订单支持自动差价。`);
  }

  // 学费差价（×100 防精度丢失）
  const fromUnitX100 = Math.round((fromPeriod.tuition * 100) / fromPeriod.periodHours);
  const toUnitX100 = Math.round((refPeriod.tuition * 100) / refPeriod.periodHours);
  const tuitionDeltaCents = Math.round(((toUnitX100 - fromUnitX100) * fromPeriod.periodHours) / 100);

  // 教材差价：仅 textbookGoodsId 不同时计；相同则视为沿用（差价 0，refTextbook=null）
  const textbookChanged = (fromPeriod.textbookGoodsId ?? null) !== (refPeriod.textbookGoodsId ?? null);
  let textbookDeltaCents = 0;
  let refTextbook: TransferDelta["refTextbook"] = null;
  if (textbookChanged) {
    if (fromPeriod.textbookRevenueRecognized) {
      throw new Error("该期教材已确认收入，无法换季（请联系运营走教材退换流程）");
    }
    textbookDeltaCents = refPeriod.textbookPaid - fromPeriod.textbookPaid;
    refTextbook = {
      goodsId: refPeriod.textbookGoodsId,
      paid: refPeriod.textbookPaid,
      originalPrice: refPeriod.textbookOriginalPrice,
    };
  }

  return {
    tuitionDeltaCents,
    textbookDeltaCents,
    totalDeltaCents: tuitionDeltaCents + textbookDeltaCents,
    refTextbook,
  };
}

/** 生成新合同编号（与 agreement-generator.ts 同规则） */
export function generateAgreementNo(): string {
  const d = new Date();
  const date = [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("");
  return `AG${date}${String(Math.floor(Math.random() * 999999)).padStart(6, "0")}`;
}

const SEASON_TAG: Record<SeasonCode, string> = {
  spring: "春", summer: "暑", autumn: "秋", winter: "寒",
};

/**
 * 作废旧合同 + 创建新合同
 * 复用规则：
 *  - 旧合同已签（status=1 + signatureUrl 非空）→ 新合同 status=1，沿用 signatureUrl/signedAt（家长不需重签）
 *  - 旧合同未签或无签名 → 新合同 status=0（待签署）
 * - PDF 生成：交给上层在事务外 fire-and-forget
 */
export async function voidAndReplaceAgreementsForPeriod(
  tx: Tx,
  periodId: string,
): Promise<{ voidedIds: string[]; newId: string | null; pdfPending: boolean }> {
  const period = await tx.orderItemPeriod.findUnique({
    where: { id: periodId },
    include: {
      orderItem: {
        select: {
          id: true, courseName: true,
          order: {
            select: {
              id: true,
              student: { select: { name: true } },
            },
          },
        },
      },
    },
  });
  if (!period) return { voidedIds: [], newId: null, pdfPending: false };

  const oldAgreements = await tx.agreement.findMany({
    where: { orderItemPeriodId: periodId, status: { in: [0, 1] } },
    select: {
      id: true, sequenceNo: true, status: true, signatureUrl: true, signedAt: true,
      studentName: true, studentGender: true, studentBirthday: true,
      studentGrade: true, studentSchool: true,
      parentName: true, parentIdNo: true, parentMobile: true,
      parentAddress: true, parentRelation: true,
    },
    orderBy: { sequenceNo: "asc" },
  });

  const voidedIds: string[] = oldAgreements.map((a) => a.id);
  if (voidedIds.length > 0) {
    await tx.agreement.updateMany({
      where: { id: { in: voidedIds } },
      data: { status: 2 }, // 2=已作废（转期触发）
    });
  }

  const seasonLabel = period.season ? SEASON_TAG[period.season as SeasonCode] : "";
  const seasonTag = period.seasonYear && seasonLabel ? `${period.seasonYear}${seasonLabel}` : null;
  const totalAmount = period.tuition + period.textbookPaid;

  const snapshot = oldAgreements[0];
  const maxSeq = oldAgreements.reduce((m, a) => Math.max(m, a.sequenceNo), 0);

  // 复用签字：仅当旧合同已签（status=1）且 signatureUrl 有效（非空且非占位）
  const reuseSignature = snapshot?.status === 1
    && snapshot.signatureUrl != null
    && snapshot.signatureUrl !== ""
    && !snapshot.signatureUrl.startsWith("pending://");

  const newAg = await tx.agreement.create({
    data: {
      orderId: period.orderItem.order.id,
      orderItemId: period.orderItem.id,
      orderItemPeriodId: period.id,
      agreementNo: generateAgreementNo(),
      sequenceNo: maxSeq + 1,
      status: reuseSignature ? 1 : 0,
      studentName: snapshot?.studentName ?? period.orderItem.order.student.name,
      studentGender: snapshot?.studentGender ?? null,
      studentBirthday: snapshot?.studentBirthday ?? null,
      studentGrade: snapshot?.studentGrade ?? null,
      studentSchool: snapshot?.studentSchool ?? null,
      parentName: snapshot?.parentName ?? null,
      parentIdNo: snapshot?.parentIdNo ?? null,
      parentMobile: snapshot?.parentMobile ?? null,
      parentAddress: snapshot?.parentAddress ?? null,
      parentRelation: snapshot?.parentRelation ?? null,
      courseName: period.orderItem.courseName,
      seasonTag,
      totalPeriod: period.periodHours,
      totalAmount,
      materialFee: 0,
      signatureUrl: reuseSignature ? snapshot.signatureUrl : null,
      signedAt: reuseSignature ? snapshot.signedAt : null,
    },
    select: { id: true },
  });

  return { voidedIds, newId: newAg.id, pdfPending: reuseSignature };
}

/**
 * 同步 OrderItem 对应的 ClassHour 余额
 */
export async function syncClassHourForTransfer(
  tx: Tx,
  orderItemId: string,
  deltaCents: number,
  transferId: string,
  operatorId: string | null,
  description: string,
  hoursDelta = 0,
): Promise<void> {
  if (deltaCents === 0 && hoursDelta === 0) return;
  const ch = await tx.classHour.findFirst({
    where: { orderItemId, deprecated: false },
    select: { id: true, periodRemains: true },
  });
  if (!ch) return;

  const update: Prisma.ClassHourUpdateInput = {};
  if (deltaCents !== 0) {
    update.tuition = { increment: deltaCents };
    update.tuitionRemains = { increment: deltaCents };
  }
  if (hoursDelta !== 0) {
    update.period = { increment: hoursDelta };
    update.periodRemains = { increment: hoursDelta };
  }
  await tx.classHour.update({ where: { id: ch.id }, data: update });

  await tx.classHourLedger.create({
    data: {
      classHourId: ch.id,
      entryType: (deltaCents > 0 || hoursDelta > 0) ? "PURCHASE" : "REFUND",
      delta: hoursDelta,
      balanceAfter: Math.max(0, ch.periodRemains + hoursDelta),
      sourceType: "period_transfer",
      sourceId: transferId,
      description,
      operatorId,
    },
  });
}

/**
 * 转期 settle 后，按时间线重排 OrderItemPeriod.seqNo
 * - 排序规则：sortPeriodsByTimeline（[年份 ASC, 春暑秋寒 ASC]）
 * - 处理唯一约束 @@unique([orderItemId, seqNo])：先把所有期 seqNo 临时设为负数，再逐个设新值
 * - 调用方：transferPeriod(same) / activatePendingTransfers / completeDowngradeTransfer 三个 settle 路径末尾
 *
 * 不动 Agreement.sequenceNo（保留与 PDF 一致性）；UI 展示通过 periodId → period.seqNo 映射保证一致。
 */
export async function reseqOrderItemPeriods(
  tx: Tx,
  orderItemId: string,
): Promise<{ reseqCount: number }> {
  const { sortPeriodsByTimeline } = await import("@/lib/season");
  const periods = await tx.orderItemPeriod.findMany({
    where: { orderItemId },
    select: { id: true, season: true, seasonYear: true, seqNo: true },
  });
  if (periods.length <= 1) return { reseqCount: 0 };

  const sorted = sortPeriodsByTimeline(periods);
  // 已经对齐：无需重排
  let aligned = true;
  for (let i = 0; i < sorted.length; i++) {
    if (sorted[i].seqNo !== i + 1) { aligned = false; break; }
  }
  if (aligned) return { reseqCount: 0 };

  // 步骤 1：所有期 seqNo 临时设为 -原seqNo - 1（避免与新值冲突，唯一性自动保留）
  await (tx as PrismaClient).$executeRaw`
    UPDATE order_item_periods
    SET "seqNo" = -"seqNo" - 1
    WHERE "orderItemId" = ${orderItemId}
  `;
  // 步骤 2：按新排序逐个设最终值
  for (let i = 0; i < sorted.length; i++) {
    await tx.orderItemPeriod.update({
      where: { id: sorted[i].id },
      data: { seqNo: i + 1 },
    });
  }
  return { reseqCount: sorted.length };
}

/**
 * fire-and-forget 生成新合同 PDF（lessons #105：串行 + 延迟启动）
 * - 1.5s 延迟：让前端管理端有时间轮询命中并关闭弹窗
 * - 串行：避免 PDFKit 并发饿死单线程 event loop
 * - 每份失败不影响下一份
 */
export function triggerAgreementPdfGenerationAsync(agreementIds: string[]): void {
  if (agreementIds.length === 0) return;
  void (async () => {
    await new Promise<void>((r) => setTimeout(r, 1500));
    const { generateAgreementPdf } = await import("@/services/agreement-pdf.service");
    for (const id of agreementIds) {
      try {
        await generateAgreementPdf(id);
      } catch (err) {
        console.error(`[转期合同 PDF] 生成失败 ${id}`, err);
      }
    }
  })();
}

/** 防御：从外部入口（如生产 cron）触发指定 transferIds 关联新合同的 PDF 生成 */
export async function regenerateTransferAgreementPdfs(transferIds: string[]): Promise<number> {
  const transfers = await prisma.periodTransfer.findMany({
    where: { id: { in: transferIds } },
    select: { newAgreementIds: true },
  });
  const ids: string[] = [];
  for (const t of transfers) {
    if (Array.isArray(t.newAgreementIds)) {
      for (const x of t.newAgreementIds) if (typeof x === "string") ids.push(x);
    }
  }
  triggerAgreementPdfGenerationAsync(ids);
  return ids.length;
}
