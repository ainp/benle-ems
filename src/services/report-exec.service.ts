/**
 * 高管报表层（W4.1-W4.4）。跨域聚合，口径全部委托现有 service：
 * finance.getRevenueDailyKPI + getInFlight；sales.getRenewRate；自查 ClassStudent/ClassHourLedger。
 */

import { prisma } from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { getRevenueDailyKPI, getInFlight } from "./report-finance.service";
import { getRenewRate } from "./report-sales.service";
import type { DateRange } from "@/lib/date-range";
import { buildOrgScopeClause, type OrgScopeInput } from "@/lib/org-scope";

export interface ExecFilters {
  range: DateRange;
  campusId?: string;
}

// ============== W4.1 CEO 大盘 ==============

export interface ExecDashboardResult {
  reconciledRevenue: number;
  reconciledCount: number;
  inFlightAmount: number;
  inFlightCount: number;
  activeStudentCount: number;
  monthPeriodsConsumed: number;
  renewOrderRate: number;
  trend: Array<{ date: string; revenue: number }>;
}

export async function getExecDashboard(filters: ExecFilters): Promise<ExecDashboardResult> {
  const { range, campusId } = filters;
  const [revenueKpi, inFlight, renewRate, activeStudent, monthConsumed, trend] = await Promise.all([
    getRevenueDailyKPI({ campusId, range }),
    getInFlight(campusId),
    getRenewRate(range, campusId),
    prisma.classStudent.count({
      where: {
        status: 1,
        ...(campusId ? { class: { campusId } } : {}),
      },
    }),
    prisma.classHourLedger.aggregate({
      where: {
        entryType: "ATTENDANCE",
        createdAt: { gte: range.from, lte: range.to },
        ...(campusId ? { classHour: { campusId } } : {}),
      },
      _sum: { delta: true },
    }),
    getRevenueTrend(range, campusId),
  ]);

  return {
    reconciledRevenue: revenueKpi.reconciledRevenue,
    reconciledCount: revenueKpi.reconciledCount,
    inFlightAmount: inFlight.summary.total.amount,
    inFlightCount: inFlight.summary.total.count,
    activeStudentCount: activeStudent,
    monthPeriodsConsumed: -(monthConsumed._sum.delta ?? 0),
    renewOrderRate: renewRate.renewOrderRate,
    trend,
  };
}

/**
 * mom/yoy 对比快照：只算「带 range 才有意义」的 4 个变化指标。
 * 月报对比表用；避开 getExecDashboard 里 inFlight/activeStudent（当前快照、与 range 无关）
 * 和 trend（对比表用不到）的无谓查询。
 */
export interface ExecCompareSnapshot {
  reconciledRevenue: number;
  reconciledCount: number;
  monthPeriodsConsumed: number;
  renewOrderRate: number;
}

export async function getExecCompareSnapshot(filters: ExecFilters): Promise<ExecCompareSnapshot> {
  const { range, campusId } = filters;
  const [revenueKpi, renewRate, consumed] = await Promise.all([
    getRevenueDailyKPI({ campusId, range }),
    getRenewRate(range, campusId),
    prisma.classHourLedger.aggregate({
      where: {
        entryType: "ATTENDANCE",
        createdAt: { gte: range.from, lte: range.to },
        ...(campusId ? { classHour: { campusId } } : {}),
      },
      _sum: { delta: true },
    }),
  ]);
  return {
    reconciledRevenue: revenueKpi.reconciledRevenue,
    reconciledCount: revenueKpi.reconciledCount,
    monthPeriodsConsumed: -(consumed._sum.delta ?? 0),
    renewOrderRate: renewRate.renewOrderRate,
  };
}

/** 按日聚合营收（仅 reconciled）— Trend 用 */
async function getRevenueTrend(range: DateRange, campusId?: string): Promise<Array<{ date: string; revenue: number }>> {
  const where: Record<string, unknown> = {
    deletedAt: null,
    status: { in: [10, 20] },
    payTime: { gte: range.from, lte: range.to },
  };
  if (campusId) where.campusId = campusId;
  const orders = await prisma.order.findMany({
    where,
    select: { payPrice: true, payTime: true },
  });
  const map = new Map<string, number>();
  for (const o of orders) {
    if (!o.payTime) continue;
    const day = o.payTime.toISOString().slice(0, 10);
    map.set(day, (map.get(day) ?? 0) + o.payPrice);
  }
  return Array.from(map.entries())
    .map(([date, revenue]) => ({ date, revenue }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

// ============== W4.2 校区对比矩阵 ==============

export interface CampusMatrixRow {
  campusId: string;
  campusName: string;
  reconciledRevenue: number;
  reconciledCount: number;
  inFlightAmount: number;
  activeStudentCount: number;
  monthPeriodsConsumed: number;
  renewOrderRate: number;
}

export async function getCampusMatrix(range: DateRange): Promise<CampusMatrixRow[]> {
  const campuses = await prisma.campus.findMany({ select: { id: true, name: true }, where: { status: 1 } });
  const rows: CampusMatrixRow[] = await Promise.all(
    campuses.map(async (c) => {
      const [kpi, students, consumed, renew] = await Promise.all([
        getRevenueDailyKPI({ campusId: c.id, range }),
        prisma.classStudent.count({ where: { status: 1, class: { campusId: c.id } } }),
        prisma.classHourLedger.aggregate({
          where: {
            entryType: "ATTENDANCE",
            createdAt: { gte: range.from, lte: range.to },
            classHour: { campusId: c.id },
          },
          _sum: { delta: true },
        }),
        getRenewRate(range, c.id),
      ]);
      return {
        campusId: c.id,
        campusName: c.name,
        reconciledRevenue: kpi.reconciledRevenue,
        reconciledCount: kpi.reconciledCount,
        inFlightAmount: kpi.inFlightAmount,
        activeStudentCount: students,
        monthPeriodsConsumed: -(consumed._sum.delta ?? 0),
        renewOrderRate: renew.renewOrderRate,
      };
    }),
  );
  return rows.sort((a, b) => b.reconciledRevenue - a.reconciledRevenue);
}

// ============== W4.3 收入确认时间线 ==============

export interface RevenueTimelinePoint {
  month: string;
  earned: number;
}

export async function getRevenueTimeline(range: DateRange, campusId: string | undefined, orgScope: OrgScopeInput): Promise<RevenueTimelinePoint[]> {
  // M2.2-ii：改写为 $queryRaw 模板字符串（消除原 $queryRawUnsafe 字符串拼接的 SQL 注入面），叠加 organizationId scope
  const campusClause = campusId ? Prisma.sql`AND ch."campusId" = ${campusId}` : Prisma.empty;
  const orgClause = buildOrgScopeClause(orgScope, (ids) => Prisma.sql`AND ch."organizationId" IN (${Prisma.join(ids)})`);
  const rows = await prisma.$queryRaw<Array<{ month: string; earned: bigint }>>(Prisma.sql`
    SELECT to_char(date_trunc('month', l."createdAt"), 'YYYY-MM') AS month,
           COALESCE(SUM((-l.delta) * ch."unitPrice"), 0)::bigint AS earned
    FROM class_hour_ledger l
    INNER JOIN class_hours ch ON ch.id = l."classHourId"
    WHERE l."entryType" = 'ATTENDANCE'::"LedgerEntryType"
      AND l.delta < 0
      AND ch.deprecated = false
      AND l."createdAt" >= ${range.from}
      AND l."createdAt" <= ${range.to}
      ${campusClause}
      ${orgClause}
    GROUP BY month
    ORDER BY month ASC
  `);
  return rows.map((r) => ({ month: r.month, earned: Number(r.earned) }));
}

// ============== W4.4 对账异常台账 ==============

export interface AnomalySummary {
  anomalyPaymentCount: number;
  anomalyPaymentAmount: number;
  mismatchRefundCount: number;
  mismatchRefundAmount: number;
  lostOrderCount: number;
  lostOrderAmount: number;
}

export async function getReconcileAnomalies(filters: ExecFilters): Promise<AnomalySummary> {
  const { range, campusId } = filters;
  const orderCampusFilter = campusId ? { order: { campusId } } : {};
  const campusFilter = campusId ? { campusId } : {};

  const [anomaly, mismatch, lost] = await Promise.all([
    prisma.payment.aggregate({
      where: {
        reviewStatus: 3,
        successTime: { gte: range.from, lte: range.to },
        ...orderCampusFilter,
      },
      _sum: { price: true },
      _count: true,
    }),
    prisma.refund.aggregate({
      where: {
        refundType: 6,
        createdAt: { gte: range.from, lte: range.to },
        ...campusFilter,
      },
      _sum: { refundPrice: true },
      _count: true,
    }),
    prisma.order.aggregate({
      where: {
        status: 30,
        cancelReasonCode: "operational_void",
        cancelledAt: { gte: range.from, lte: range.to },
        ...(campusId ? { campusId } : {}),
      },
      _sum: { payPrice: true },
      _count: true,
    }),
  ]);
  return {
    anomalyPaymentCount: anomaly._count,
    anomalyPaymentAmount: anomaly._sum.price ?? 0,
    mismatchRefundCount: mismatch._count,
    mismatchRefundAmount: mismatch._sum.refundPrice ?? 0,
    lostOrderCount: lost._count,
    lostOrderAmount: lost._sum.payPrice ?? 0,
  };
}
