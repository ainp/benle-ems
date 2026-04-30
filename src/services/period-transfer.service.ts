/**
 * 学员转期 Service
 *
 * 转期规则：
 *   - 春 ↔ 秋 / 暑 ↔ 寒：same（免费）
 *   - 春秋 → 暑寒：downgrade（免费）
 *   - 暑寒 → 春秋：upgrade（需付费，通过"升档 SKU"新订单补差）
 *
 * 数据模型：原地修改 OrderItemPeriod.season/seasonYear/classId
 *          + PeriodTransfer 审计记录（含转期前快照）
 */

import { prisma } from "@/lib/prisma";
import type { Prisma, PrismaClient } from "@prisma/client";
import type { SeasonCode } from "@/lib/season";

type TxClient = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

const SEASON_TIER: Record<SeasonCode, "standard" | "intensive"> = {
  spring: "standard",
  autumn: "standard",
  summer: "intensive",
  winter: "intensive",
};

export type TransferKind = "same" | "downgrade" | "upgrade";

/** 判定转期类型 */
export function classifyTransfer(from: SeasonCode, to: SeasonCode): TransferKind {
  const fromTier = SEASON_TIER[from];
  const toTier = SEASON_TIER[to];
  if (fromTier === toTier) return "same";
  if (fromTier === "standard" && toTier === "intensive") return "downgrade";
  return "upgrade"; // intensive -> standard
}

export interface TransferRequest {
  fromPeriodId: string;
  toSeason: SeasonCode;
  toSeasonYear: number;
  toClassId?: string | null;
  note?: string;
  operatorId?: string;
}

/** 预检：返回转期类型 + 是否需补差 + 源期快照 */
export async function previewTransfer(req: TransferRequest) {
  const period = await prisma.orderItemPeriod.findUnique({
    where: { id: req.fromPeriodId },
    include: {
      orderItem: {
        select: {
          id: true, courseId: true, courseName: true,
          order: { select: { id: true, campusId: true, studentId: true } },
        },
      },
    },
  });
  if (!period) throw new Error("期不存在");
  if (period.consumedHours > 0) throw new Error("已消耗课时的期不可转");
  if (period.refundedAt) throw new Error("已退费的期不可转");
  // P5：rolling SKU 期次没有季节，不参与"换季"转期；如要换班直接改 classId
  if (period.season == null || period.seasonYear == null) {
    throw new Error("不分季节（rolling）的期次不支持换季转期，仅可手动改班");
  }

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

  return {
    kind,
    needsUpgradeOrder: kind === "upgrade",
    period: {
      id: period.id,
      orderItemId: period.orderItem.id,
      courseId: period.orderItem.courseId,
      courseName: period.orderItem.courseName,
      season: fromSeason, seasonYear: fromSeasonYear, classId: period.classId,
      tuition: period.tuition, textbookPaid: period.textbookPaid,
      order: period.orderItem.order,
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
 * - same / downgrade：事务内原地修改 period + 创建 active transfer 记录
 * - upgrade：创建 pending transfer，不动 period，等补差订单生效
 */
export async function transferPeriod(req: TransferRequest) {
  const preview = await previewTransfer(req);

  return prisma.$transaction(async (tx) => {
    const fromSnapshot = {
      fromSeason: preview.period.season,
      fromSeasonYear: preview.period.seasonYear,
      fromClassId: preview.period.classId,
    };

    if (preview.kind === "upgrade") {
      const transfer = await tx.periodTransfer.create({
        data: {
          fromPeriodId: preview.period.id,
          ...fromSnapshot,
          toSeason: preview.target.season,
          toSeasonYear: preview.target.seasonYear,
          toClassId: preview.target.classId,
          transferKind: "upgrade",
          status: "pending",
          operatorId: req.operatorId,
          note: req.note,
        },
      });
      return { kind: preview.kind, status: "pending", transfer };
    }

    // same / downgrade：立即生效
    await tx.orderItemPeriod.update({
      where: { id: preview.period.id },
      data: {
        season: preview.target.season,
        seasonYear: preview.target.seasonYear,
        classId: preview.target.classId,
      },
    });
    const transfer = await tx.periodTransfer.create({
      data: {
        fromPeriodId: preview.period.id,
        ...fromSnapshot,
        toSeason: preview.target.season,
        toSeasonYear: preview.target.seasonYear,
        toClassId: preview.target.classId,
        transferKind: preview.kind,
        status: "active",
        operatorId: req.operatorId,
        note: req.note,
      },
    });
    return { kind: preview.kind, status: "active", transfer };
  });
}

/**
 * 激活待处理的升档转期（升档订单创建成功时调用）
 * - 对 transferIds 中每条 pending transfer：修改对应 period + 标记 active + 关联 upgradeOrderId
 * - 二次校验 period 仍可转（consumedHours=0 && refundedAt=null）
 */
export async function activatePendingTransfers(
  tx: TxClient | Prisma.TransactionClient,
  transferIds: string[],
  upgradeOrderId: string,
) {
  if (transferIds.length === 0) return { activated: 0 };
  const transfers = await tx.periodTransfer.findMany({
    where: { id: { in: transferIds }, status: "pending" },
    include: { fromPeriod: true },
  });
  let activated = 0;
  for (const t of transfers) {
    if (t.fromPeriod.consumedHours > 0) throw new Error(`期 ${t.fromPeriod.seqNo} 已消耗课时`);
    if (t.fromPeriod.refundedAt) throw new Error(`期 ${t.fromPeriod.seqNo} 已退费`);
    await tx.orderItemPeriod.update({
      where: { id: t.fromPeriodId },
      data: {
        season: t.toSeason,
        seasonYear: t.toSeasonYear,
        classId: t.toClassId,
      },
    });
    await tx.periodTransfer.update({
      where: { id: t.id },
      data: { status: "active", upgradeOrderId },
    });
    activated++;
  }
  return { activated };
}

/** 查 period 的转期历史 */
export async function getTransferHistory(periodId: string) {
  return prisma.periodTransfer.findMany({
    where: { fromPeriodId: periodId },
    orderBy: { createdAt: "desc" },
    include: {
      operator: { select: { id: true, nickname: true } },
      upgradeOrder: { select: { id: true, no: true } },
    },
  });
}
