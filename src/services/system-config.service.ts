import { prisma } from "@/lib/prisma";
import {
  RENEW_THRESHOLD_ROLLING_KEY,
  RENEW_THRESHOLD_SEASONAL_KEY,
  getRenewThresholds,
  invalidateRenewThresholdsCache,
} from "./discount-eligibility";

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
  await prisma.$transaction([
    prisma.systemConfig.upsert({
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
    }),
    prisma.systemConfig.upsert({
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
    }),
  ]);
  invalidateRenewThresholdsCache();
  return readRenewThresholds();
}
