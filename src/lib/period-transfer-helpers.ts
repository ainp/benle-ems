/**
 * 转期辅助：差价计算 + 合同作废/占位
 *
 * 差价口径（用户决策）：订单实付派
 *   fromUnit = OrderItemPeriod.tuition / periodHours
 *   toUnit   = 同 OrderItem 内同 toSeason 期的 unitPrice（订单已分摊优惠后）
 *   priceDelta = (toUnit - fromUnit) × period.periodHours，单位：分
 *
 * 同档转期（春↔秋 / 寒↔暑）：fromUnit = toUnit，差价 = 0
 * 跨档转期（升档/降档）：必须能从同 OrderItem 找到 toSeason 期作参考；找不到则抛错
 */
import type { Prisma, PrismaClient } from "@prisma/client";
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
  return "upgrade"; // intensive -> standard
}

/**
 * 计算转期差价（单位：分，正补/负退/0免费）
 * 找参考期顺序：
 *  1. 同 orderItemId + season=toSeason 的任一非自身期（取最早 seqNo）
 *  2. 找不到 → 抛错（提示销售订单 SKU 不含该季节）
 */
export async function calcPriceDeltaCents(
  tx: Tx,
  fromPeriod: { id: string; orderItemId: string; tuition: number; periodHours: number },
  toSeason: SeasonCode,
): Promise<number> {
  if (fromPeriod.periodHours <= 0) return 0;
  const fromUnitX100 = Math.round((fromPeriod.tuition * 100) / fromPeriod.periodHours);

  const refPeriod = await tx.orderItemPeriod.findFirst({
    where: {
      orderItemId: fromPeriod.orderItemId,
      season: toSeason,
      id: { not: fromPeriod.id },
    },
    orderBy: { seqNo: "asc" },
    select: { tuition: true, periodHours: true },
  });

  if (!refPeriod || refPeriod.periodHours <= 0) {
    throw new Error(
      `订单内未找到 ${toSeason} 期作差价参考。仅含完整四季 SKU 的订单支持自动差价。`,
    );
  }
  const toUnitX100 = Math.round((refPeriod.tuition * 100) / refPeriod.periodHours);
  // (toUnitX100 - fromUnitX100) × periodHours / 100
  return Math.round(((toUnitX100 - fromUnitX100) * fromPeriod.periodHours) / 100);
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

/** 季节中文标签（与 lib/season.ts 一致，避免循环依赖） */
const SEASON_TAG: Record<SeasonCode, string> = {
  spring: "春", summer: "暑", autumn: "秋", winter: "寒",
};

/**
 * 作废旧合同 + 创建新合同占位（status=0 待签署）
 * - 旧合同：status=2（已作废，与 0=待签署 / 1=已签署 区分）
 * - 新合同：复制学员/监护人快照，金额按当前 OrderItemPeriod.tuition + textbookPaid
 * - PDF 生成：留待家长重新签字时由现有 signAndGenerateAgreements 处理
 *
 * 返回 { voidedIds, newId }
 */
export async function voidAndReplaceAgreementsForPeriod(
  tx: Tx,
  periodId: string,
): Promise<{ voidedIds: string[]; newId: string | null }> {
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
  if (!period) return { voidedIds: [], newId: null };

  const oldAgreements = await tx.agreement.findMany({
    where: { orderItemPeriodId: periodId, status: { in: [0, 1] } },
    select: {
      id: true, sequenceNo: true,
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

  // 复用第一份旧合同的家长快照（如有），保证家长信息一致
  const snapshot = oldAgreements[0];
  const maxSeq = oldAgreements.reduce((m, a) => Math.max(m, a.sequenceNo), 0);

  const newAg = await tx.agreement.create({
    data: {
      orderId: period.orderItem.order.id,
      orderItemId: period.orderItem.id,
      orderItemPeriodId: period.id,
      agreementNo: generateAgreementNo(),
      sequenceNo: maxSeq + 1,
      status: 0, // 待签署（家长需重新签字）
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
    },
    select: { id: true },
  });

  return { voidedIds, newId: newAg.id };
}

/**
 * 同步 OrderItem 对应的 ClassHour 余额
 * - tuition += deltaCents（正补/负退）
 * - tuitionRemains += deltaCents（同步可消耗余额）
 * - 课时数（period / periodRemains）不变
 * - 写一条 Ledger 记录（PURCHASE 或 REFUND）
 */
export async function syncClassHourForTransfer(
  tx: Tx,
  orderItemId: string,
  deltaCents: number,
  transferId: string,
  operatorId: string | null,
  description: string,
): Promise<void> {
  if (deltaCents === 0) return;
  const ch = await tx.classHour.findFirst({
    where: { orderItemId, deprecated: false },
    select: { id: true, tuition: true, tuitionRemains: true, periodRemains: true },
  });
  if (!ch) return;
  await tx.classHour.update({
    where: { id: ch.id },
    data: {
      tuition: { increment: deltaCents },
      tuitionRemains: { increment: deltaCents },
    },
  });
  await tx.classHourLedger.create({
    data: {
      classHourId: ch.id,
      entryType: deltaCents > 0 ? "PURCHASE" : "REFUND",
      delta: 0, // 不动课时数
      balanceAfter: ch.periodRemains,
      sourceType: "period_transfer",
      sourceId: transferId,
      description,
      operatorId,
    },
  });
}
