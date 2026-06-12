import { prisma } from "@/lib/prisma";
import type { Prisma, PrismaClient } from "@prisma/client";
import { runScopedTx } from "@/lib/prisma-rls-context";
import type { OrgScopeInput } from "@/lib/org-scope";

/** 可接受全局 prisma 或事务客户端（事务内必须传 tx，否则触发「事务内禁用全局 prisma」守卫）。 */
type DbClient = PrismaClient | Prisma.TransactionClient;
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

// ============== P2-A 收款账户轮换人工开关 ==============

/**
 * 轮换开关 key 前缀：`rotation_enabled.{orgId}.{channel}`。
 * 语义：作用于「集团（Organization）+ 渠道」维度 —— 与 resolvePayeeAccount 的轮换池维度一致。
 * 默认 true（无配置=开，保持历史「池≥2 自动轮换」行为）；仅显式存 "0"/"false" 才关闭。
 * 关闭后：即便真实独立账户池 ≥2，也强制退化为本校自收（且人工指定收款账户一并失效）。
 */
export const ROTATION_ENABLED_PREFIX = "rotation_enabled.";

function rotationKey(orgId: string, channel: "wechat" | "alipay"): string {
  return `${ROTATION_ENABLED_PREFIX}${orgId}.${channel}`;
}

/** SystemConfig.value → 布尔；缺失=true（默认开）。仅 "0"/"false"（忽略大小写）判为关。 */
function parseRotationFlag(value: string | undefined): boolean {
  if (value === undefined) return true;
  const v = value.trim().toLowerCase();
  return v !== "0" && v !== "false";
}

/**
 * 读某集团某渠道的轮换开关（给 resolvePayeeAccount / listPayeeAccountCandidates 用，调用方已持 orgId）。
 * 默认 true。事务内调用必须传 tx（system_configs 无 RLS，tx.systemConfig 可读；用全局 prisma 会触发原子性守卫）。
 */
export async function getRotationEnabled(orgId: string, channel: "wechat" | "alipay", db: DbClient = prisma): Promise<boolean> {
  const row = await db.systemConfig.findUnique({
    where: { key: rotationKey(orgId, channel) },
    select: { value: true },
  });
  return parseRotationFlag(row?.value);
}

/**
 * 按校区读两个渠道的轮换开关（给 GET API / 校区弹窗用）。
 * 校区无 organizationId（理论上不该有）→ 返回 null，前端提示「该校区未归属集团」。
 * 防跨组织读取（Codex stop-review）：这里用全局 prisma（superuser bypass RLS），必须显式校验
 * campus.organizationId ∈ 调用者 orgScope，否则加盟商管理员可传任意 campusId 偷看别组织的开关。
 */
export async function getRotationEnabledMapByCampus(
  campusId: string,
  orgScope: OrgScopeInput,
): Promise<{ orgId: string; wechat: boolean; alipay: boolean } | null> {
  const campus = await prisma.campus.findUnique({
    where: { id: campusId },
    select: { organizationId: true },
  });
  const orgId = campus?.organizationId;
  if (!orgId) return null;
  if (!orgScope.orgScopeAll && !orgScope.orgIds.includes(orgId)) {
    throw new Error("无权查看该校区的轮换开关");
  }
  const rows = await prisma.systemConfig.findMany({
    where: { key: { in: [rotationKey(orgId, "wechat"), rotationKey(orgId, "alipay")] } },
    select: { key: true, value: true },
  });
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return {
    orgId,
    wechat: parseRotationFlag(map.get(rotationKey(orgId, "wechat"))),
    alipay: parseRotationFlag(map.get(rotationKey(orgId, "alipay"))),
  };
}

/**
 * 按校区写某渠道轮换开关（仅 super_admin，资金敏感，由入口 route 守卫）。
 * 写到集团维度 key → 同集团所有校区生效。
 */
export async function updateRotationEnabledByCampus(
  campusId: string,
  channel: "wechat" | "alipay",
  enabled: boolean,
  ctx: { userId: string; orgScope: OrgScopeInput },
): Promise<{ orgId: string; channel: "wechat" | "alipay"; enabled: boolean }> {
  const campus = await prisma.campus.findUnique({
    where: { id: campusId },
    select: { organizationId: true },
  });
  const orgId = campus?.organizationId;
  if (!orgId) throw new Error("该校区未归属任何集团（Organization），无法配置轮换开关");
  // 防跨组织写入（防御纵深；当前 PATCH 已 super_admin only=orgScopeAll，将来放开写权限也安全）
  if (!ctx.orgScope.orgScopeAll && !ctx.orgScope.orgIds.includes(orgId)) {
    throw new Error("无权配置该校区的轮换开关");
  }
  const key = rotationKey(orgId, channel);
  const value = enabled ? "1" : "0";
  await prisma.systemConfig.upsert({
    where: { key },
    create: { key, value, updatedById: ctx.userId },
    update: { value, updatedById: ctx.userId },
  });
  return { orgId, channel, enabled };
}
