/**
 * M3-A 第四批：加盟商月度营收异常告警
 *
 * 设计：
 *  - 输入：某加盟商某月的 FranchiseSettlement
 *  - 比对：上月（MoM 环比） + 去年同月（YoY 同比）的 grossRevenueCents
 *  - 触发：|delta| ≥ threshold（默认 20%）且对照基数 ≥ baseAmount（默认 ¥1000）
 *  - 通知：HQ（super_admin ∪ hq_finance）+ 该 org 的 franchisee_owner/franchisee_admin
 *  - 幂等：Notification.type=franchise_revenue_anomaly + relatedId=`anomaly:<settlementId>`
 *
 * 边界（防噪声）：
 *  - 上月/去年同月无 settlement → 该维度 skip
 *  - 当前月营收 = 0 且无对照差异 → 全 skip（新加盟商/暂停期不打扰）
 *  - 对照月 grossRevenueCents < baseAmount 且当前也小 → 基数太小，skip 该维度
 *
 * SystemConfig（可热调，无需部署）：
 *  - franchise_anomaly.threshold              默认 "0.2"      （20%）
 *  - franchise_anomaly.base_amount_cents      默认 "100000"   （¥1000）
 *
 * 不做：
 *  - schema 改动（不加 Settlement.anomalyDetectedAt 字段，告警是观察性而非状态）
 *  - 季节性白名单（v1 不解决暑期暴涨等正常波动，文档说明可手动改阈值）
 */

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";
import { notifyHqFinance } from "@/lib/notifications/notify-hq-finance";

// ====== SystemConfig 默认值（fallback） ======

export const ANOMALY_THRESHOLD_KEY = "franchise_anomaly.threshold";
export const ANOMALY_BASE_AMOUNT_KEY = "franchise_anomaly.base_amount_cents";
export const ANOMALY_THRESHOLD_DEFAULT = 0.2; // 20%
export const ANOMALY_BASE_AMOUNT_DEFAULT_CENTS = 100_000; // ¥1000

export interface AnomalyConfig {
  threshold: number;
  baseAmountCents: number;
}

/** 读 SystemConfig；非法/缺失 fallback 默认值（绝不抛错，告警链路必须健壮） */
export async function loadAnomalyConfig(): Promise<AnomalyConfig> {
  const rows = await prisma.systemConfig.findMany({
    where: { key: { in: [ANOMALY_THRESHOLD_KEY, ANOMALY_BASE_AMOUNT_KEY] } },
    select: { key: true, value: true },
  });
  const map = new Map(rows.map((r) => [r.key, r.value]));

  let threshold = ANOMALY_THRESHOLD_DEFAULT;
  const t = map.get(ANOMALY_THRESHOLD_KEY);
  if (t) {
    const n = Number(t);
    // 阈值必须 > 0 且 ≤ 10（1000% 上限，防止误填 20 表示"20"绝对数失效）
    if (Number.isFinite(n) && n > 0 && n <= 10) threshold = n;
  }

  let baseAmountCents = ANOMALY_BASE_AMOUNT_DEFAULT_CENTS;
  const b = map.get(ANOMALY_BASE_AMOUNT_KEY);
  if (b) {
    const n = Number(b);
    if (Number.isFinite(n) && n >= 0 && Number.isInteger(n)) baseAmountCents = n;
  }

  return { threshold, baseAmountCents };
}

// ====== 月份算术 ======

/** YYYY-MM ± deltaMonths（deltaMonths 可为负） */
export function shiftMonth(periodMonth: string, deltaMonths: number): string {
  const [yStr, mStr] = periodMonth.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) {
    throw new Error(`非法 periodMonth=${periodMonth}，必须为 YYYY-MM 格式且月份 01-12`);
  }
  const totalIdx = y * 12 + (m - 1) + deltaMonths;
  const newY = Math.floor(totalIdx / 12);
  const newM = (totalIdx % 12 + 12) % 12 + 1; // 兜底负 mod
  return `${newY}-${String(newM).padStart(2, "0")}`;
}

// ====== 检测算法 ======

export type AnomalyDimension = "mom" | "yoy";

export interface AnomalyDimensionDetail {
  dimension: AnomalyDimension;
  prevPeriodMonth: string;
  prevGrossRevenueCents: number | null; // null=无对照数据
  /** 百分比（小数）：(current-prev)/prev；prev=0 时记为 null（用 absoluteIncrease 描述） */
  deltaRate: number | null;
  /** 该维度是否触发告警 */
  triggered: boolean;
  /** skip 原因（未触发时填，便于日志） */
  skipReason?: "no_prev_data" | "below_base_amount" | "no_change";
}

export interface AnomalyDetectionResult {
  settlementId: string;
  organizationId: string;
  periodMonth: string;
  currentGrossRevenueCents: number;
  config: AnomalyConfig;
  dimensions: AnomalyDimensionDetail[];
  /** 任一维度 triggered=true 即整体异常 */
  anyTriggered: boolean;
}

interface SettlementSnapshot {
  id: string;
  organizationId: string;
  periodMonth: string;
  grossRevenueCents: number;
}

function toSnapshot(row: {
  id: string;
  organizationId: string;
  periodMonth: string;
  grossRevenueCents: bigint | number;
}): SettlementSnapshot {
  return {
    id: row.id,
    organizationId: row.organizationId,
    periodMonth: row.periodMonth,
    grossRevenueCents: Number(row.grossRevenueCents),
  };
}

/**
 * 计算单维度告警。
 *
 * 规则：
 *  1. prev 不存在（null）→ skip(no_prev_data)
 *  2. prev < baseAmount 且 current < baseAmount → skip(below_base_amount)（双方都小，噪声太大）
 *  3. prev === current → skip(no_change)
 *  4. prev === 0 && current > 0 → 视为新增，按 current 是否 ≥ baseAmount 触发
 *  5. 其他 → |delta| = |current-prev|/prev，与 threshold 对比
 */
function evaluateDimension(
  dimension: AnomalyDimension,
  current: number,
  prev: number | null,
  prevPeriodMonth: string,
  config: AnomalyConfig,
): AnomalyDimensionDetail {
  if (prev === null) {
    return {
      dimension,
      prevPeriodMonth,
      prevGrossRevenueCents: null,
      deltaRate: null,
      triggered: false,
      skipReason: "no_prev_data",
    };
  }

  // 双方都太小 → 不告警
  if (prev < config.baseAmountCents && current < config.baseAmountCents) {
    return {
      dimension,
      prevPeriodMonth,
      prevGrossRevenueCents: prev,
      deltaRate: prev === 0 ? null : (current - prev) / prev,
      triggered: false,
      skipReason: "below_base_amount",
    };
  }

  // 完全相等 → 跳过
  if (prev === current) {
    return {
      dimension,
      prevPeriodMonth,
      prevGrossRevenueCents: prev,
      deltaRate: 0,
      triggered: false,
      skipReason: "no_change",
    };
  }

  // prev=0 且 current > 0：视为新增。current ≥ baseAmount 时触发（已被上一守卫间接保证）
  if (prev === 0) {
    return {
      dimension,
      prevPeriodMonth,
      prevGrossRevenueCents: 0,
      deltaRate: null, // ∞，用 null 表示"从 0 起步"
      triggered: current >= config.baseAmountCents,
    };
  }

  const delta = (current - prev) / prev;
  return {
    dimension,
    prevPeriodMonth,
    prevGrossRevenueCents: prev,
    deltaRate: delta,
    triggered: Math.abs(delta) >= config.threshold,
  };
}

/** 主检测：拿单 settlement 跑 MoM + YoY 两维度 */
export async function detectRevenueAnomaly(settlementId: string): Promise<AnomalyDetectionResult> {
  const current = await prisma.franchiseSettlement.findUnique({
    where: { id: settlementId },
    select: { id: true, organizationId: true, periodMonth: true, grossRevenueCents: true },
  });
  if (!current) {
    throw new Error(`Settlement 不存在：${settlementId}`);
  }

  const currentSnapshot = toSnapshot(current);
  const config = await loadAnomalyConfig();

  const momPeriodMonth = shiftMonth(currentSnapshot.periodMonth, -1);
  const yoyPeriodMonth = shiftMonth(currentSnapshot.periodMonth, -12);

  const [momRow, yoyRow] = await Promise.all([
    prisma.franchiseSettlement.findUnique({
      where: { organizationId_periodMonth: { organizationId: currentSnapshot.organizationId, periodMonth: momPeriodMonth } },
      select: { id: true, organizationId: true, periodMonth: true, grossRevenueCents: true },
    }),
    prisma.franchiseSettlement.findUnique({
      where: { organizationId_periodMonth: { organizationId: currentSnapshot.organizationId, periodMonth: yoyPeriodMonth } },
      select: { id: true, organizationId: true, periodMonth: true, grossRevenueCents: true },
    }),
  ]);

  const momDetail = evaluateDimension(
    "mom",
    currentSnapshot.grossRevenueCents,
    momRow ? Number(momRow.grossRevenueCents) : null,
    momPeriodMonth,
    config,
  );
  const yoyDetail = evaluateDimension(
    "yoy",
    currentSnapshot.grossRevenueCents,
    yoyRow ? Number(yoyRow.grossRevenueCents) : null,
    yoyPeriodMonth,
    config,
  );

  return {
    settlementId: currentSnapshot.id,
    organizationId: currentSnapshot.organizationId,
    periodMonth: currentSnapshot.periodMonth,
    currentGrossRevenueCents: currentSnapshot.grossRevenueCents,
    config,
    dimensions: [momDetail, yoyDetail],
    anyTriggered: momDetail.triggered || yoyDetail.triggered,
  };
}

// ====== 通知触达 ======

const ANOMALY_NOTIFICATION_TYPE = "franchise_revenue_anomaly";

interface OrgInfo {
  id: string;
  code: string;
  name: string;
  shortName: string | null;
}

const NOTIFICATION_TITLE_MAX_LENGTH = 200;

function truncateForTitle(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  if (maxLength <= 0) return "";
  if (maxLength <= 3) return text.slice(0, maxLength);
  return `${text.slice(0, maxLength - 3)}...`;
}

function buildAnomalyTitle(org: OrgInfo, periodMonth: string, dimensions: AnomalyDimensionDetail[]): string {
  const triggered = dimensions.filter((d) => d.triggered);
  // 描述方向：环比/同比 + 升/降
  const parts = triggered.map((d) => {
    const label = d.dimension === "mom" ? "环比" : "同比";
    if (d.deltaRate === null) return `${label}从 0 起步`;
    const sign = d.deltaRate >= 0 ? "+" : "";
    return `${label}${sign}${(d.deltaRate * 100).toFixed(1)}%`;
  });
  const tail = ` ${periodMonth} 营收异常（${parts.join("，")}）`;
  const preferredName = org.shortName?.trim() || org.code.trim() || org.name;
  const maxNameLength = NOTIFICATION_TITLE_MAX_LENGTH - tail.length;
  return `${truncateForTitle(preferredName, maxNameLength)}${tail}`;
}

function buildAnomalyBody(
  detection: AnomalyDetectionResult,
  org: OrgInfo,
): Prisma.InputJsonObject {
  return {
    settlementId: detection.settlementId,
    organizationId: org.id,
    organizationCode: org.code,
    organizationName: org.name,
    periodMonth: detection.periodMonth,
    currentGrossRevenueCents: detection.currentGrossRevenueCents,
    threshold: detection.config.threshold,
    baseAmountCents: detection.config.baseAmountCents,
    dimensions: detection.dimensions.map((d) => ({
      dimension: d.dimension,
      prevPeriodMonth: d.prevPeriodMonth,
      prevGrossRevenueCents: d.prevGrossRevenueCents,
      deltaRate: d.deltaRate,
      triggered: d.triggered,
      skipReason: d.skipReason ?? null,
    })),
    link: `/admin/franchise/settlements?id=${detection.settlementId}`,
    actionHint: "请前往加盟分润页核对营收数据；如属正常波动可在系统设置调整告警阈值",
  };
}

/** 通知该 org 的 franchisee_owner/franchisee_admin（仿照 sendPendingSettlementNotification 的 per-user 幂等模式） */
async function notifyFranchiseeUsers(
  detection: AnomalyDetectionResult,
  org: OrgInfo,
): Promise<{ sent: number; skipped: null } | { sent: 0; skipped: "no_recipients" | "exists" }> {
  const rels = await prisma.userOrganization.findMany({
    where: {
      organizationId: detection.organizationId,
      scopeRole: { in: ["franchisee_owner", "franchisee_admin"] },
      user: { status: 1 },
    },
    select: { userId: true },
  });
  const userIds = Array.from(new Set(rels.map((r) => r.userId)));
  if (userIds.length === 0) return { sent: 0, skipped: "no_recipients" };

  // per-user 幂等：同 settlement 的 anomaly 通知已经发给该 user 就不重发
  const existing = await prisma.notification.findMany({
    where: {
      type: ANOMALY_NOTIFICATION_TYPE,
      userId: { in: userIds },
      body: { path: ["settlementId"], equals: detection.settlementId },
    },
    select: { userId: true },
  });
  const existingUserIds = new Set(existing.map((n) => n.userId).filter((id): id is string => Boolean(id)));
  const missingUserIds = userIds.filter((uid) => !existingUserIds.has(uid));
  if (missingUserIds.length === 0) return { sent: 0, skipped: "exists" };

  const title = buildAnomalyTitle(org, detection.periodMonth, detection.dimensions);
  const body = buildAnomalyBody(detection, org);

  await prisma.notification.createMany({
    data: missingUserIds.map((uid) => ({
      userId: uid,
      type: ANOMALY_NOTIFICATION_TYPE,
      title,
      body,
      relatedType: "franchise_settlement",
      relatedId: `anomaly:${detection.settlementId}`,
    })),
  });

  return { sent: missingUserIds.length, skipped: null };
}

export interface NotifyAnomalyResult {
  settlementId: string;
  triggered: boolean;
  hqResult: Awaited<ReturnType<typeof notifyHqFinance>>;
  franchiseeResult: Awaited<ReturnType<typeof notifyFranchiseeUsers>>;
}

/** 双端触达：未触发时直接返回 noop，不查 org / 不写通知 */
export async function notifyRevenueAnomaly(detection: AnomalyDetectionResult): Promise<NotifyAnomalyResult> {
  if (!detection.anyTriggered) {
    return {
      settlementId: detection.settlementId,
      triggered: false,
      hqResult: { sent: 0, skipped: "no_recipients" } as Awaited<ReturnType<typeof notifyHqFinance>>,
      franchiseeResult: { sent: 0, skipped: "no_recipients" } as Awaited<ReturnType<typeof notifyFranchiseeUsers>>,
    };
  }

  const org = await prisma.organization.findUnique({
    where: { id: detection.organizationId },
    select: { id: true, code: true, name: true, shortName: true },
  });
  if (!org) {
    throw new Error(`Organization 不存在：${detection.organizationId}`);
  }

  const title = buildAnomalyTitle(org, detection.periodMonth, detection.dimensions);
  const body = buildAnomalyBody(detection, org);

  // HQ 端：一次性建（notifyHqFinance 已合并 super_admin ∪ hq_finance + relatedId 幂等）
  const hqResult = await notifyHqFinance({
    type: ANOMALY_NOTIFICATION_TYPE,
    title,
    body,
    relatedType: "franchise_settlement",
    relatedId: `anomaly:${detection.settlementId}`,
  });

  const franchiseeResult = await notifyFranchiseeUsers(detection, org);

  return {
    settlementId: detection.settlementId,
    triggered: true,
    hqResult,
    franchiseeResult,
  };
}

// ====== 批量入口（cron 用） ======

export interface RunAnomalyDetectionOptions {
  /** 仅处理这些 org（白名单单跑） */
  organizationIds?: string[] | null;
  /** dryRun：仅扫描 + 检测 + 打印，不写通知 */
  dryRun?: boolean;
}

export interface RunAnomalyDetectionSummary {
  periodMonth: string;
  scanned: number;
  triggered: number;
  notified: number;
  skipped: number;
  triggeredDetails: Array<{
    orgCode: string;
    orgName: string;
    settlementId: string;
    dimensions: AnomalyDimensionDetail[];
  }>;
}

/**
 * 扫该月份所有 settlement → 跑检测 → 触发即通知。
 *
 * cron 调用顺序：franchise-monthly-settlement (02:00) → franchise-revenue-anomaly (03:00)
 * 解耦：本函数只读 settlement 表，月结 cron 必须已先跑完。
 */
export async function runAnomalyDetectionForPeriod(
  periodMonth: string,
  options?: RunAnomalyDetectionOptions,
): Promise<RunAnomalyDetectionSummary> {
  const where: Prisma.FranchiseSettlementWhereInput = { periodMonth };
  if (options?.organizationIds && options.organizationIds.length > 0) {
    where.organizationId = { in: options.organizationIds };
  } else if (options?.organizationIds && options.organizationIds.length === 0) {
    // 显式传空数组：返回 0（防止误传退化为全量）
    return { periodMonth, scanned: 0, triggered: 0, notified: 0, skipped: 0, triggeredDetails: [] };
  }

  const settlements = await prisma.franchiseSettlement.findMany({
    where,
    select: {
      id: true,
      organizationId: true,
      organization: { select: { code: true, name: true } },
    },
    orderBy: { organizationId: "asc" },
  });

  const prefix = options?.dryRun
    ? "[job:franchise-revenue-anomaly][DRY-RUN]"
    : "[job:franchise-revenue-anomaly]";

  let triggered = 0;
  let notified = 0;
  let skipped = 0;
  const triggeredDetails: RunAnomalyDetectionSummary["triggeredDetails"] = [];

  for (const s of settlements) {
    try {
      const detection = await detectRevenueAnomaly(s.id);
      if (!detection.anyTriggered) {
        skipped++;
        continue;
      }
      triggered++;
      triggeredDetails.push({
        orgCode: s.organization.code,
        orgName: s.organization.name,
        settlementId: s.id,
        dimensions: detection.dimensions,
      });

      if (options?.dryRun) {
        console.log(
          `${prefix} 命中 ${s.organization.code}/${s.organization.name} settlement=${s.id}`,
          JSON.stringify(detection.dimensions),
        );
        continue;
      }

      const result = await notifyRevenueAnomaly(detection);
      const hqSent = result.hqResult.sent;
      const feSent = result.franchiseeResult.sent;
      if (hqSent > 0 || feSent > 0) notified++;
      console.log(
        `${prefix} ${s.organization.code}/${s.organization.name} 告警已发 HQ=${hqSent} franchisee=${feSent}`,
      );
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`${prefix} ${s.organization.code} settlement=${s.id} 失败：${msg}`);
      skipped++;
    }
  }

  console.log(
    `${prefix} period=${periodMonth} 完成：扫描=${settlements.length} 触发=${triggered} 通知=${notified} 跳过=${skipped}`,
  );

  return {
    periodMonth,
    scanned: settlements.length,
    triggered,
    notified,
    skipped,
    triggeredDetails,
  };
}
