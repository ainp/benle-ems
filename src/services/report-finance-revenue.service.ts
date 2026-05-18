/**
 * W2.1 营收日报 service（plan_reports.md §5.1）。
 *
 * 口径委托：
 * - reconciled / inFlight 直接查 Order
 * - deferred / earned / goods 委托 class-hour-balance.service（lessons #127 #130）
 */

import { prisma } from "@/lib/prisma";
import * as Balance from "./class-hour-balance.service";
import type { DateRange } from "@/lib/date-range";

export interface FinanceFilters {
  /** 已经过 resolveCampusFilter，undefined = super_admin 看全公司 */
  campusId?: string;
  range: DateRange;
}

export interface RevenueDailyKPI {
  reconciledRevenue: number;
  reconciledCount: number;
  inFlightAmount: number;
  inFlightCount: number;
  deferredRevenue: number;
  earnedRevenue: number;
  goodsRevenue: number;
}

export interface CampusBreakdownRow {
  campusId: string;
  campusName: string;
  reconciledRevenue: number;
  reconciledCount: number;
  inFlightAmount: number;
  inFlightCount: number;
}

export interface RevenueDailyResult {
  kpi: RevenueDailyKPI;
  byCampus: CampusBreakdownRow[];
  trend: RevenueTrendPoint[];
}

export interface RevenueTrendPoint {
  date: string;
  reconciledRevenue: number;
  inFlightAmount: number;
}

export async function getRevenueDailyKPI(filters: FinanceFilters): Promise<RevenueDailyKPI> {
  const { range, campusId } = filters;
  const campusWhere = campusId ? { campusId } : {};
  const payTimeWhere = { payTime: { gte: range.from, lte: range.to } };

  const [reconciledStats, inFlightStats, deferredRev, earnedRev, goodsRev] = await Promise.all([
    prisma.order.aggregate({
      where: { ...campusWhere, ...payTimeWhere, deletedAt: null, status: { in: [10, 20] } },
      _sum: { payPrice: true },
      _count: true,
    }),
    prisma.order.aggregate({
      where: { ...campusWhere, ...payTimeWhere, deletedAt: null, status: 5 },
      _sum: { payPrice: true },
      _count: true,
    }),
    Balance.getDeferredRevenue(prisma, { campusId }),
    Balance.getEarnedRevenue(prisma, { campusId, dateFrom: range.from, dateTo: range.to }),
    Balance.getGoodsRevenue(prisma, { campusId, dateFrom: range.from, dateTo: range.to }),
  ]);

  return {
    reconciledRevenue: reconciledStats._sum.payPrice ?? 0,
    reconciledCount: reconciledStats._count,
    inFlightAmount: inFlightStats._sum.payPrice ?? 0,
    inFlightCount: inFlightStats._count,
    deferredRevenue: deferredRev,
    earnedRevenue: earnedRev,
    goodsRevenue: goodsRev,
  };
}

export async function getRevenueByCampus(filters: FinanceFilters): Promise<CampusBreakdownRow[]> {
  const { range, campusId } = filters;
  const where: Record<string, unknown> = {
    deletedAt: null,
    status: { in: [5, 10, 20] },
    payTime: { gte: range.from, lte: range.to },
  };
  if (campusId) where.campusId = campusId;

  const rows = await prisma.order.groupBy({
    by: ["campusId", "status"],
    where,
    _sum: { payPrice: true },
    _count: true,
  });

  const campusIds = Array.from(new Set(rows.map((r) => r.campusId).filter((id): id is string => !!id)));
  const campuses = campusIds.length
    ? await prisma.campus.findMany({ where: { id: { in: campusIds } }, select: { id: true, name: true } })
    : [];
  const nameMap = Object.fromEntries(campuses.map((c) => [c.id, c.name]));

  const grouped: Record<string, CampusBreakdownRow> = {};
  for (const r of rows) {
    if (!r.campusId) continue;
    const key = r.campusId;
    if (!grouped[key]) {
      grouped[key] = {
        campusId: key,
        campusName: nameMap[key] ?? key,
        reconciledRevenue: 0, reconciledCount: 0,
        inFlightAmount: 0, inFlightCount: 0,
      };
    }
    if (r.status === 5) {
      grouped[key].inFlightAmount += r._sum.payPrice ?? 0;
      grouped[key].inFlightCount += r._count;
    } else {
      grouped[key].reconciledRevenue += r._sum.payPrice ?? 0;
      grouped[key].reconciledCount += r._count;
    }
  }

  return Object.values(grouped).sort((a, b) => b.reconciledRevenue - a.reconciledRevenue);
}

/** 每日趋势线：按日聚合 status∈{10,20} 已对账营收 + status=5 在途资金 */
export async function getRevenueTrendDaily(filters: FinanceFilters): Promise<RevenueTrendPoint[]> {
  const { range, campusId } = filters;
  const where: Record<string, unknown> = {
    deletedAt: null,
    status: { in: [5, 10, 20] },
    payTime: { gte: range.from, lte: range.to },
  };
  if (campusId) where.campusId = campusId;
  const orders = await prisma.order.findMany({
    where,
    select: { payPrice: true, payTime: true, status: true },
  });
  const map = new Map<string, RevenueTrendPoint>();
  for (const o of orders) {
    if (!o.payTime) continue;
    const day = o.payTime.toISOString().slice(0, 10);
    let p = map.get(day);
    if (!p) {
      p = { date: day, reconciledRevenue: 0, inFlightAmount: 0 };
      map.set(day, p);
    }
    if (o.status === 5) p.inFlightAmount += o.payPrice;
    else p.reconciledRevenue += o.payPrice;
  }
  return Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
}

export async function getRevenueDaily(filters: FinanceFilters): Promise<RevenueDailyResult> {
  const [kpi, byCampus, trend] = await Promise.all([
    getRevenueDailyKPI(filters),
    getRevenueByCampus(filters),
    getRevenueTrendDaily(filters),
  ]);
  return { kpi, byCampus, trend };
}
