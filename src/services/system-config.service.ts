import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
import {
  RENEW_THRESHOLD_ROLLING_KEY,
  RENEW_THRESHOLD_SEASONAL_KEY,
  getRenewThresholds,
  invalidateRenewThresholdsCache,
} from "./discount-eligibility";

// ============== 销售月目标（分） ==============

/** 全局默认月目标 key */
export const SALES_MONTH_TARGET_DEFAULT_KEY = "sales_month_target.default";
/** 个人月目标 key 前缀（key = `sales_month_target.user.${userId}`） */
export const SALES_MONTH_TARGET_USER_PREFIX = "sales_month_target.user.";
/** 硬兜底默认值（分）：¥50,000 */
export const SALES_MONTH_TARGET_FALLBACK_CENTS = 50_000_00;

/**
 * 读取销售月目标（单位：分）。
 * 优先级：个人 key > 全局 default > 硬兜底 50000 元。
 *
 * @param userId 可选；传入则先查 user-specific 覆盖
 */
export async function getSalesMonthTargetCents(userId?: string): Promise<number> {
  const keys: string[] = [];
  if (userId) keys.push(SALES_MONTH_TARGET_USER_PREFIX + userId);
  keys.push(SALES_MONTH_TARGET_DEFAULT_KEY);

  const rows = await prisma.systemConfig.findMany({
    where: { key: { in: keys } },
    select: { key: true, value: true },
  });
  const map = new Map(rows.map((r) => [r.key, r.value]));

  for (const k of keys) {
    const v = map.get(k);
    if (v) {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0) return Math.floor(n);
    }
  }
  return SALES_MONTH_TARGET_FALLBACK_CENTS;
}

/**
 * 更新销售月目标。
 * @param scope { kind: "default" } 或 { kind: "user", userId }
 * @param cents 分；≥0 整数
 */
export async function updateSalesMonthTarget(
  scope: { kind: "default" } | { kind: "user"; userId: string },
  cents: number,
  ctx: { userId: string },
) {
  if (!Number.isInteger(cents) || cents < 0) {
    throw new Error("月目标必须是 ≥0 的整数（单位：分）");
  }
  const key = scope.kind === "default"
    ? SALES_MONTH_TARGET_DEFAULT_KEY
    : SALES_MONTH_TARGET_USER_PREFIX + scope.userId;
  await prisma.systemConfig.upsert({
    where: { key },
    create: { key, value: String(cents), updatedById: ctx.userId },
    update: { value: String(cents), updatedById: ctx.userId },
  });
  return { key, cents };
}

/**
 * 读续费门槛（薄包装，便于 UI 直接拿 { rolling, seasonal }）
 */
export async function readRenewThresholds() {
  return getRenewThresholds();
}

/**
 * 写续费门槛（仅 super_admin 可调用）
 * 入参为整数 ≥0；写入 system_configs 两行
 */
export async function updateRenewThresholds(
  input: { rollingThreshold: number; seasonalThreshold: number },
  ctx: { userId: string },
) {
  const { rollingThreshold, seasonalThreshold } = input;
  if (!Number.isInteger(rollingThreshold) || rollingThreshold < 0) {
    throw new Error("rollingThreshold 必须是 ≥0 的整数");
  }
  if (!Number.isInteger(seasonalThreshold) || seasonalThreshold < 0) {
    throw new Error("seasonalThreshold 必须是 ≥0 的整数");
  }
  // M2.6 阶段 3：续费门槛是全局 system_configs（非单 org），bypass 由入口 route 注入。
  // 原数组事务 prisma.$transaction([...]) 收敛为 runScopedTx 顺序 tx.xx（同样单事务原子；
  // 避免数组事务每个 op 经扩展 hook 各偷连接破坏原子性 — 阶段 2.5 挂 withRlsInjection 的前提）。
  await runScopedTx(async (tx) => {
    await tx.systemConfig.upsert({
      where: { key: RENEW_THRESHOLD_ROLLING_KEY },
      create: {
        key: RENEW_THRESHOLD_ROLLING_KEY,
        value: String(rollingThreshold),
        updatedById: ctx.userId,
      },
      update: {
        value: String(rollingThreshold),
        updatedById: ctx.userId,
      },
    });
    await tx.systemConfig.upsert({
      where: { key: RENEW_THRESHOLD_SEASONAL_KEY },
      create: {
        key: RENEW_THRESHOLD_SEASONAL_KEY,
        value: String(seasonalThreshold),
        updatedById: ctx.userId,
      },
      update: {
        value: String(seasonalThreshold),
        updatedById: ctx.userId,
      },
    });
  });
  invalidateRenewThresholdsCache();
  return readRenewThresholds();
}
