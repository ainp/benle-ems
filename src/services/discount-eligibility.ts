import { prisma } from "@/lib/prisma";
import type { Prisma, PrismaClient } from "@prisma/client";

// 续费门槛 SystemConfig key
export const RENEW_THRESHOLD_ROLLING_KEY = "renew_threshold_rolling";
export const RENEW_THRESHOLD_SEASONAL_KEY = "renew_threshold_seasonal";

// Default 兜底（应与 migration 中的默认行同步；仅在 SystemConfig 表被人为清空时使用）
const DEFAULT_THRESHOLD_ROLLING = 40;
const DEFAULT_THRESHOLD_SEASONAL = 30;

// 历史订单口径（按用户决策 C）：已支付且未全退
export const RENEW_HISTORY_ORDER_STATUSES = [5, 10, 20] as const;

type Tx = PrismaClient | Prisma.TransactionClient;

/**
 * 读续费门槛（从 system_configs 表，缺则用 default）
 */
export async function getRenewThresholds(tx: Tx = prisma) {
  const rows = await tx.systemConfig.findMany({
    where: { key: { in: [RENEW_THRESHOLD_ROLLING_KEY, RENEW_THRESHOLD_SEASONAL_KEY] } },
  });
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const parse = (k: string, fallback: number) => {
    const v = map.get(k);
    const n = v == null ? NaN : parseInt(v, 10);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  return {
    rollingThreshold: parse(RENEW_THRESHOLD_ROLLING_KEY, DEFAULT_THRESHOLD_ROLLING),
    seasonalThreshold: parse(RENEW_THRESHOLD_SEASONAL_KEY, DEFAULT_THRESHOLD_SEASONAL),
  };
}

/**
 * 累计学生在某 CourseCategory 下指定 seasonality 的历史已购课时
 * - 仅看 status ∈ {5,10,20} 的订单（已支付且未全退）
 * - 仅看课程项（skuId 非空 + course 在目标 category 内）
 * - 课时取 OrderItem.period（订单创建时的快照，与 SKU.period 保持一致）
 */
async function sumPurchasedHoursByCategory(
  studentId: string,
  courseCategoryId: string,
  seasonality: "rolling" | "seasonal",
  tx: Tx,
): Promise<number> {
  const items = await tx.orderItem.findMany({
    where: {
      order: {
        studentId,
        status: { in: [...RENEW_HISTORY_ORDER_STATUSES] },
        deletedAt: null,
      },
      skuId: { not: null },
      course: { categoryId: courseCategoryId },
      sku: { seasonality },
    },
    select: { period: true },
  });
  return items.reduce((sum, i) => sum + (i.period ?? 0), 0);
}

export type RenewEligibilityResult = {
  eligible: boolean;
  rollingHours: number;
  seasonalHours: number;
  rollingThreshold: number;
  seasonalThreshold: number;
  triggeredBy: "rolling" | "seasonal" | null;
};

/**
 * 续费资格判定（OR 语义：rolling 或 seasonal 历史课时任一达标即激活）
 *
 * 关键决策（plan §0）：
 *   - A: 累计范围 = 同 CourseCategory
 *   - C: 历史口径 = 已支付未全退（status ∈ {5,10,20}）
 *   - D': OR 语义，本次买什么形态都享续费政策
 *   - G: v1 不限时间窗口（未来用 eligibilityRule.maxMonthsSinceLastOrder 接入）
 */
export async function isRenewEligible(
  studentId: string,
  courseCategoryId: string,
  tx: Tx = prisma,
): Promise<RenewEligibilityResult> {
  const [{ rollingThreshold, seasonalThreshold }, rollingHours, seasonalHours] = await Promise.all([
    getRenewThresholds(tx),
    sumPurchasedHoursByCategory(studentId, courseCategoryId, "rolling", tx),
    sumPurchasedHoursByCategory(studentId, courseCategoryId, "seasonal", tx),
  ]);

  const rollingOk = rollingHours >= rollingThreshold;
  const seasonalOk = seasonalHours >= seasonalThreshold;
  const eligible = rollingOk || seasonalOk;

  return {
    eligible,
    rollingHours,
    seasonalHours,
    rollingThreshold,
    seasonalThreshold,
    triggeredBy: rollingOk ? "rolling" : seasonalOk ? "seasonal" : null,
  };
}

/**
 * 自动判定订单业务类型（聚合多 SKU / 多 category 整单结论）
 *
 * 规则（plan §0 D + D'）：
 *  - 整单只能一种业务类型
 *  - 订单包含的所有不同 CourseCategory 都续费 eligible 才判 'renew'
 *  - 任一 category 不 eligible → 整单 'new'
 *  - 纯商品订单（无课程 SKU）→ 'new'
 */
export async function autoJudgeOrderBusinessType(
  studentId: string,
  skuIds: string[],
  tx: Tx = prisma,
): Promise<{ businessType: "new" | "renew"; perCategory: Array<{ categoryId: string; result: RenewEligibilityResult }> }> {
  const validSkuIds = skuIds.filter((id) => !!id);
  if (validSkuIds.length === 0) {
    return { businessType: "new", perCategory: [] };
  }
  const skus = await tx.courseSku.findMany({
    where: { id: { in: validSkuIds } },
    select: { course: { select: { categoryId: true } } },
  });
  const categoryIds = Array.from(new Set(skus.map((s) => s.course.categoryId)));
  if (categoryIds.length === 0) return { businessType: "new", perCategory: [] };

  const perCategory = await Promise.all(
    categoryIds.map(async (categoryId) => ({
      categoryId,
      result: await isRenewEligible(studentId, categoryId, tx),
    })),
  );
  const businessType = perCategory.every((c) => c.result.eligible) ? "renew" : "new";
  return { businessType, perCategory };
}

/**
 * 阶梯命中（仅 type=3 续费阶梯政策用）
 * 多档命中时取 minHours 最大的（最高优档）；都不命中返回 null
 */
export function pickRenewTier(
  tiers: Array<{ priceTier: number; minHours: number; maxHours: number | null; value: number }>,
  totalHours: number,
  priceTier: number,
) {
  const candidates = tiers.filter(
    (t) =>
      t.priceTier === priceTier &&
      totalHours >= t.minHours &&
      (t.maxHours == null || totalHours <= t.maxHours),
  );
  if (candidates.length === 0) return null;
  return candidates.reduce((best, t) => (t.minHours > best.minHours ? t : best));
}
