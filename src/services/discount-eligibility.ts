import { prisma } from "@/lib/prisma";
import type { Prisma, PrismaClient } from "@prisma/client";

// 续费门槛 SystemConfig key
export const RENEW_THRESHOLD_ROLLING_KEY = "renew_threshold_rolling";
export const RENEW_THRESHOLD_SEASONAL_KEY = "renew_threshold_seasonal";

const DEFAULT_THRESHOLD_ROLLING = 40;
const DEFAULT_THRESHOLD_SEASONAL = 30;

// 历史订单口径（按用户决策 C）：已支付且未全退
export const RENEW_HISTORY_ORDER_STATUSES = [5, 10, 20] as const;

type Tx = PrismaClient | Prisma.TransactionClient;

// 续费门槛进程内缓存（calculatePrice 是预览/下单热路径，避免每次查 DB）
// PATCH /api/admin/system-configs/renew-thresholds 写入后会调 invalidateRenewThresholdsCache 主动失效
const CACHE_TTL_MS = 5 * 60 * 1000;
let thresholdCache: { value: { rollingThreshold: number; seasonalThreshold: number }; expiresAt: number } | null = null;

export function invalidateRenewThresholdsCache() {
  thresholdCache = null;
}

export async function getRenewThresholds(tx: Tx = prisma) {
  if (thresholdCache && thresholdCache.expiresAt > Date.now()) return thresholdCache.value;
  const rows = await tx.systemConfig.findMany({
    where: { key: { in: [RENEW_THRESHOLD_ROLLING_KEY, RENEW_THRESHOLD_SEASONAL_KEY] } },
  });
  const map = new Map(rows.map((r) => [r.key, r.value]));
  const parse = (k: string, fallback: number) => {
    const v = map.get(k);
    const n = v == null ? NaN : parseInt(v, 10);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  const value = {
    rollingThreshold: parse(RENEW_THRESHOLD_ROLLING_KEY, DEFAULT_THRESHOLD_ROLLING),
    seasonalThreshold: parse(RENEW_THRESHOLD_SEASONAL_KEY, DEFAULT_THRESHOLD_SEASONAL),
  };
  thresholdCache = { value, expiresAt: Date.now() + CACHE_TTL_MS };
  return value;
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
 * 单 category 续费资格判定。底层走批量 helper 复用同一条聚合 SQL。
 */
export async function isRenewEligible(
  studentId: string,
  courseCategoryId: string,
  tx: Tx = prisma,
): Promise<RenewEligibilityResult> {
  const { thresholds, perCategory } = await aggregateRenewHours(studentId, [courseCategoryId], tx);
  const hit = perCategory.find((c) => c.categoryId === courseCategoryId);
  const rollingHours = hit?.rollingHours ?? 0;
  const seasonalHours = hit?.seasonalHours ?? 0;
  const rollingOk = rollingHours >= thresholds.rollingThreshold;
  const seasonalOk = seasonalHours >= thresholds.seasonalThreshold;
  return {
    eligible: rollingOk || seasonalOk,
    rollingHours, seasonalHours,
    rollingThreshold: thresholds.rollingThreshold,
    seasonalThreshold: thresholds.seasonalThreshold,
    triggeredBy: rollingOk ? "rolling" : seasonalOk ? "seasonal" : null,
  };
}

/**
 * 批量聚合：一次 groupBy 查所有 (category × seasonality) 的历史课时
 * 避免 N+1（旧版每 category 跑 2 次 findMany + JS reduce）
 */
async function aggregateRenewHours(
  studentId: string,
  courseCategoryIds: string[],
  tx: Tx,
) {
  const thresholds = await getRenewThresholds(tx);
  if (courseCategoryIds.length === 0) {
    return { thresholds, perCategory: [] as Array<{ categoryId: string; categoryName: string; rollingHours: number; seasonalHours: number }> };
  }
  // 一次拿所有相关 orderItem，按 category + seasonality 聚合
  const items = await tx.orderItem.findMany({
    where: {
      order: {
        studentId,
        status: { in: [...RENEW_HISTORY_ORDER_STATUSES] },
        deletedAt: null,
      },
      skuId: { not: null },
      course: { categoryId: { in: courseCategoryIds } },
    },
    select: {
      period: true,
      course: { select: { categoryId: true, category: { select: { name: true } } } },
      sku: { select: { seasonality: true } },
    },
  });
  // 按 category 聚合
  const map = new Map<string, { categoryId: string; categoryName: string; rollingHours: number; seasonalHours: number }>();
  // 先填空（即使没历史也要返回行，避免 UI 区分 undefined vs 0）
  const categoryNames = await tx.courseCategory.findMany({
    where: { id: { in: courseCategoryIds } },
    select: { id: true, name: true },
  });
  for (const c of categoryNames) {
    map.set(c.id, { categoryId: c.id, categoryName: c.name, rollingHours: 0, seasonalHours: 0 });
  }
  for (const it of items) {
    const cid = it.course?.categoryId;
    if (!cid) continue;
    const entry = map.get(cid);
    if (!entry) continue;
    const hours = it.period ?? 0;
    if (it.sku?.seasonality === "rolling") entry.rollingHours += hours;
    else if (it.sku?.seasonality === "seasonal") entry.seasonalHours += hours;
  }
  return { thresholds, perCategory: Array.from(map.values()) };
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
): Promise<{
  businessType: "new" | "renew";
  perCategory: Array<{ categoryId: string; categoryName: string; result: RenewEligibilityResult }>;
}> {
  const validSkuIds = skuIds.filter((id) => !!id);
  if (validSkuIds.length === 0) return { businessType: "new", perCategory: [] };

  const skus = await tx.courseSku.findMany({
    where: { id: { in: validSkuIds } },
    select: { course: { select: { categoryId: true } } },
  });
  const categoryIds = Array.from(new Set(skus.map((s) => s.course.categoryId)));
  if (categoryIds.length === 0) return { businessType: "new", perCategory: [] };

  const { thresholds, perCategory } = await aggregateRenewHours(studentId, categoryIds, tx);
  const enriched = perCategory.map((c) => {
    const rollingOk = c.rollingHours >= thresholds.rollingThreshold;
    const seasonalOk = c.seasonalHours >= thresholds.seasonalThreshold;
    return {
      categoryId: c.categoryId,
      categoryName: c.categoryName,
      result: {
        eligible: rollingOk || seasonalOk,
        rollingHours: c.rollingHours, seasonalHours: c.seasonalHours,
        rollingThreshold: thresholds.rollingThreshold,
        seasonalThreshold: thresholds.seasonalThreshold,
        triggeredBy: (rollingOk ? "rolling" : seasonalOk ? "seasonal" : null) as "rolling" | "seasonal" | null,
      },
    };
  });
  const businessType = enriched.every((c) => c.result.eligible) ? "renew" : "new";
  return { businessType, perCategory: enriched };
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
