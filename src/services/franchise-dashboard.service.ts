/**
 * 加盟商运营看板（HQ 视角，M3-A 第五批 — 2026-05-21）
 *
 * 数据来源：FranchiseSettlement (status≥2 入图) + Organization (活跃口径) + Notification (异常告警 timeline)
 *
 * 设计：
 *  - 一次性返回看板全部 widget 数据，前端零并发 fetch
 *  - 30s 内存微缓存（key=`${from}|${to}`），与 home/summary 共享同套路
 *  - HQ-only：权限校验在 API 层（orgScopeAll===true），service 层默认全公司视图
 *
 * 口径（用户已拍板）：
 *  - status≥2 才入营收趋势/Top10/分润占比/状态分布（避免未确认 settlement 污染资产口径）
 *  - status=1 单独算入「待确认」KPI 黄牌提醒
 *  - 异常告警 timeline 复用 Notification.type='franchise_revenue_anomaly'，取近 30 天 createdAt
 *
 * 性能：
 *  - 一次 prisma.findMany 拉窗口内全部 settlement (≤ N×12 ≤ 几百行)
 *  - JS 端按 organizationId/periodMonth 二维聚合，零 N+1
 *  - 活跃 Org / Org 元信息一次 findMany
 *  - 待确认 KPI 一次 count
 *  - 异常 timeline 一次 findMany limit 30
 *  ⇒ 总 4 次 DB query 出全部 widget 数据
 */

import { prisma } from "@/lib/prisma";
import {
  recentMonthsWindow,
  enumerateMonths,
  type FranchiseDashboardQueryInput,
} from "@/schemas/franchise-settlement";

/** widget 通用类型（对齐 home-summary KpiPayload 风格） */
export interface DashboardKpi {
  key: string;
  label: string;
  value: number | string;
  unit?: string;
  tone?: "default" | "warning" | "danger" | "success";
  hint?: string;
}

export interface RevenueTrendPoint {
  /** YYYY-MM */
  month: string;
  /** 营收口径（已对账，cents） */
  grossCents: number;
  netCents: number;
  tuitionCents: number;
  /** 该月份入图的 settlement 计数（前端 tooltip 用） */
  settlementCount: number;
}

export interface RoyaltyBreakdownSlice {
  key: "royalty" | "management_fee" | "org_net";
  label: string;
  valueCents: number;
}

export interface OrgRankRow {
  organizationId: string;
  orgCode: string;
  orgName: string;
  shortName: string | null;
  /** 总应付（royalty + management fee）窗口累计 cents */
  totalPayableCents: number;
  /** 毛收入窗口累计 cents */
  grossRevenueCents: number;
  /** 入图 settlement 数（避免 1 个月异常孤值排前） */
  settlementCount: number;
}

export interface StatusSlice {
  status: number;
  label: string;
  count: number;
}

export interface AnomalyTimelineRow {
  notificationId: string;
  createdAt: string;
  organizationId: string | null;
  orgCode: string | null;
  orgName: string | null;
  periodMonth: string | null;
  settlementId: string | null;
  /** 告警维度：mom / yoy 等 */
  dimensions: { dimension: string; deltaRate: number; triggered: boolean }[];
}

export interface FranchiseDashboardData {
  range: { from: string; to: string; months: string[] };
  kpis: DashboardKpi[];
  revenueTrend: RevenueTrendPoint[];
  royaltyBreakdown: RoyaltyBreakdownSlice[];
  top10Orgs: OrgRankRow[];
  statusDistribution: StatusSlice[];
  anomalyTimeline: AnomalyTimelineRow[];
  /** 数据时间戳（缓存命中时也带，便于前端展示 N 秒前 */
  generatedAt: string;
}

const STATUS_LABEL: Record<number, string> = {
  1: "待确认",
  2: "已确认",
  3: "已付款",
  4: "争议中",
  5: "已核销",
};

// ============== 30s 内存缓存（同 home-summary 套路） ==============

interface CacheEntry {
  data: FranchiseDashboardData;
  expiresAt: number;
}
const CACHE = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 30_000;

/** 异常告警 timeline UI 展示上限（KPI 计数不受此限制，用全量 distinct 总数） */
const ANOMALY_TIMELINE_LIMIT = 30;

function cacheKey(from: string, to: string): string {
  return `${from}|${to}`;
}

/** 测试钩子：清空缓存 */
export function _clearDashboardCacheForTest(): void {
  CACHE.clear();
}

// ============== 主入口 ==============

export async function getFranchiseDashboard(
  input: FranchiseDashboardQueryInput = {},
): Promise<FranchiseDashboardData> {
  const window = input.from && input.to
    ? { from: input.from, to: input.to }
    : recentMonthsWindow(12);
  const { from, to } = window;

  const key = cacheKey(from, to);
  const cached = CACHE.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  const months = enumerateMonths(from, to);
  const anomalyWindowStart = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

  // 5 个并行 query — 不存在依赖关系
  // 告警拆两路：
  //   1) raw SQL COUNT(DISTINCT relatedId) 拿真实告警事件数 + 涉及加盟商数（PG 引擎计算，零内存压力）
  //   2) distinct + take=30 拿 timeline 详情（DB 端 DISTINCT ON 后 LIMIT 30，避免无上限内存去重）
  const [settlements, anomalyTotals, anomalies, pendingCount, activeOrgCount] = await Promise.all([
    prisma.franchiseSettlement.findMany({
      where: {
        periodMonth: { gte: from, lte: to },
        status: { gte: 2 },
      },
      select: {
        id: true,
        organizationId: true,
        periodMonth: true,
        status: true,
        grossRevenueCents: true,
        netRevenueCents: true,
        tuitionRevenueCents: true,
        royaltyAmountCents: true,
        managementFeeCents: true,
        totalPayableCents: true,
        organization: {
          select: { id: true, code: true, name: true, shortName: true, type: true, status: true },
        },
      },
    }),
    // KPI 用：DB 端聚合 COUNT(DISTINCT) — 单 row 返回，零内存压力，无论 30 天内告警有多少
    // org_count 用 jsonb body->>'organizationId' 二级抽取（business notify 写入时已落 body.organizationId）
    prisma.$queryRaw<[{ anomaly_count: bigint; org_count: bigint }]>`
      SELECT
        COUNT(DISTINCT "relatedId")::bigint AS anomaly_count,
        COUNT(DISTINCT (body->>'organizationId'))::bigint AS org_count
      FROM notifications
      WHERE type = 'franchise_revenue_anomaly'
        AND "createdAt" >= ${anomalyWindowStart}
    `,
    // Timeline 用：DB 端 DISTINCT ON (relatedId) + LIMIT 30，每个 relatedId 取 createdAt 最大那条
    // take 与 ANOMALY_TIMELINE_LIMIT 绑定，确保 DB 返回行数 ≤ 30，零无上限风险
    prisma.notification.findMany({
      where: {
        type: "franchise_revenue_anomaly",
        createdAt: { gte: anomalyWindowStart },
      },
      distinct: ["relatedId"],
      orderBy: [{ relatedId: "desc" }, { createdAt: "desc" }],
      take: ANOMALY_TIMELINE_LIMIT,
      select: {
        id: true,
        createdAt: true,
        relatedId: true,
        body: true,
      },
    }),
    prisma.franchiseSettlement.count({
      where: {
        periodMonth: { gte: from, lte: to },
        status: 1,
      },
    }),
    prisma.organization.count({
      where: { type: "franchisee", status: 1, deletedAt: null },
    }),
  ]);

  // ============== 1. 营收趋势（12 月堆叠） ==============
  const monthAgg = new Map<string, { gross: bigint; net: bigint; tuition: bigint; count: number }>();
  for (const m of months) monthAgg.set(m, { gross: BigInt(0), net: BigInt(0), tuition: BigInt(0), count: 0 });
  for (const s of settlements) {
    const slot = monthAgg.get(s.periodMonth);
    if (!slot) continue; // 防御：周期外不计入
    slot.gross += s.grossRevenueCents;
    slot.net += s.netRevenueCents;
    slot.tuition += s.tuitionRevenueCents;
    slot.count += 1;
  }
  const revenueTrend: RevenueTrendPoint[] = months.map((m) => {
    const slot = monthAgg.get(m)!;
    return {
      month: m,
      grossCents: Number(slot.gross),
      netCents: Number(slot.net),
      tuitionCents: Number(slot.tuition),
      settlementCount: slot.count,
    };
  });

  // ============== 2. Top10 加盟商排行（按 totalPayable desc） ==============
  const orgAgg = new Map<
    string,
    {
      org: { id: string; code: string; name: string; shortName: string | null };
      totalPayable: bigint;
      gross: bigint;
      count: number;
    }
  >();
  for (const s of settlements) {
    if (!s.organization) continue;
    let row = orgAgg.get(s.organizationId);
    if (!row) {
      row = {
        org: {
          id: s.organization.id,
          code: s.organization.code,
          name: s.organization.name,
          shortName: s.organization.shortName,
        },
        totalPayable: BigInt(0),
        gross: BigInt(0),
        count: 0,
      };
      orgAgg.set(s.organizationId, row);
    }
    row.totalPayable += s.totalPayableCents;
    row.gross += s.grossRevenueCents;
    row.count += 1;
  }
  const top10Orgs: OrgRankRow[] = [...orgAgg.values()]
    .sort((a, b) => {
      const diff = b.totalPayable - a.totalPayable;
      return diff > BigInt(0) ? 1 : diff < BigInt(0) ? -1 : 0;
    })
    .slice(0, 10)
    .map((r) => ({
      organizationId: r.org.id,
      orgCode: r.org.code,
      orgName: r.org.name,
      shortName: r.org.shortName,
      totalPayableCents: Number(r.totalPayable),
      grossRevenueCents: Number(r.gross),
      settlementCount: r.count,
    }));

  // ============== 3. 分润占比 donut ==============
  let royaltyTotal = BigInt(0);
  let mgmtFeeTotal = BigInt(0);
  let grossTotal = BigInt(0);
  for (const s of settlements) {
    royaltyTotal += s.royaltyAmountCents;
    mgmtFeeTotal += s.managementFeeCents;
    grossTotal += s.grossRevenueCents;
  }
  const orgNet = grossTotal - royaltyTotal - mgmtFeeTotal;
  const royaltyBreakdown: RoyaltyBreakdownSlice[] = [
    { key: "royalty", label: "总部分润", valueCents: Number(royaltyTotal) },
    { key: "management_fee", label: "管理费", valueCents: Number(mgmtFeeTotal) },
    { key: "org_net", label: "加盟商净留存", valueCents: Number(orgNet < BigInt(0) ? BigInt(0) : orgNet) },
  ];

  // ============== 4. 状态分布 pie（同窗口含 status=1） ==============
  // status=1 不在 settlements 数组中（status≥2 才入图），需要单独 count by status
  // 复用：status=1 已有 pendingCount，status≥2 已在 settlements
  const statusBuckets: Record<number, number> = { 1: pendingCount, 2: 0, 3: 0, 4: 0, 5: 0 };
  for (const s of settlements) {
    statusBuckets[s.status] = (statusBuckets[s.status] ?? 0) + 1;
  }
  const statusDistribution: StatusSlice[] = [1, 2, 3, 4, 5]
    .map((st) => ({
      status: st,
      label: STATUS_LABEL[st] ?? `状态${st}`,
      count: statusBuckets[st] ?? 0,
    }))
    .filter((r) => r.count > 0);

  // ============== 5. 异常告警 timeline（近 30 天） ==============
  // anomalies 已在 DB 端 DISTINCT ON (relatedId) + LIMIT ANOMALY_TIMELINE_LIMIT，每条对应一个 distinct relatedId
  // distinct 配合 orderBy [relatedId desc, createdAt desc]，结果按 relatedId 排序，需重新按 createdAt 排
  // KPI anomaly_count 用 anomalyTotals（raw SQL COUNT DISTINCT），timeline 仅做 UI 展示
  const sortedAnomalies = [...anomalies].sort(
    (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
  );
  const anomalyTimeline: AnomalyTimelineRow[] = sortedAnomalies.map((n) => {
    // body 是 JSON：franchise-revenue-anomaly service 写入 { settlementId, organizationId, orgCode, orgName, periodMonth, dimensions:[{dimension, deltaRate, triggered}] }
    const body = (n.body ?? {}) as Record<string, unknown>;
    const dims = Array.isArray(body.dimensions) ? body.dimensions : [];
    return {
      notificationId: n.id,
      createdAt: n.createdAt.toISOString(),
      organizationId: typeof body.organizationId === "string" ? body.organizationId : null,
      orgCode: typeof body.orgCode === "string" ? body.orgCode : null,
      orgName: typeof body.orgName === "string" ? body.orgName : null,
      periodMonth: typeof body.periodMonth === "string" ? body.periodMonth : null,
      settlementId: typeof body.settlementId === "string" ? body.settlementId : null,
      dimensions: dims
        .filter((d): d is Record<string, unknown> => typeof d === "object" && d !== null)
        .map((d) => ({
          dimension: typeof d.dimension === "string" ? d.dimension : "unknown",
          deltaRate: typeof d.deltaRate === "number" ? d.deltaRate : 0,
          triggered: d.triggered === true,
        })),
    };
  });

  // ============== 6. KPI 卡 ==============
  const currentMonth = months[months.length - 1];
  const currentMonthSlot = monthAgg.get(currentMonth);
  const currentMonthRoyalty = settlements
    .filter((s) => s.periodMonth === currentMonth)
    .reduce((acc, s) => acc + s.royaltyAmountCents, BigInt(0));

  // KPI 用 anomalyTotals raw SQL COUNT(DISTINCT) — DB 端聚合，永不被 timeline LIMIT 截断
  const anomalyCount = Number(anomalyTotals[0]?.anomaly_count ?? BigInt(0));
  const anomalyOrgCount = Number(anomalyTotals[0]?.org_count ?? BigInt(0));

  const kpis: DashboardKpi[] = [
    {
      key: "active_orgs",
      label: "活跃加盟商",
      value: activeOrgCount,
      unit: "家",
      tone: "default",
    },
    {
      key: "current_month_gross",
      label: `${currentMonth} 营收合计`,
      value: formatCentsToYuan(Number(currentMonthSlot?.gross ?? BigInt(0))),
      unit: "元",
      tone: "default",
      hint: `${currentMonthSlot?.count ?? 0} 份月结入图`,
    },
    {
      key: "current_month_royalty",
      label: `${currentMonth} 应收分润`,
      value: formatCentsToYuan(Number(currentMonthRoyalty)),
      unit: "元",
      tone: "success",
    },
    {
      key: "pending_settlements",
      label: "待确认月结",
      value: pendingCount,
      unit: "份",
      tone: pendingCount > 0 ? "warning" : "default",
      hint: pendingCount > 0 ? "请加盟商及时确认" : undefined,
    },
    {
      key: "anomaly_count",
      label: "近 30 天异常告警",
      value: anomalyCount,
      unit: "条",
      tone: anomalyCount > 0 ? "danger" : "success",
      hint: anomalyCount > 0 ? `涉 ${anomalyOrgCount} 家加盟商` : "无异常",
    },
  ];

  const data: FranchiseDashboardData = {
    range: { from, to, months },
    kpis,
    revenueTrend,
    royaltyBreakdown,
    top10Orgs,
    statusDistribution,
    anomalyTimeline,
    generatedAt: new Date().toISOString(),
  };

  CACHE.set(key, { data, expiresAt: Date.now() + CACHE_TTL_MS });
  return data;
}

function formatCentsToYuan(cents: number): string {
  return (cents / 100).toFixed(2);
}
