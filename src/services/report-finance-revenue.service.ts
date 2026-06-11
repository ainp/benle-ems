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
  /** P2-C 实收现金双口径（记账营收 vs 实际到账法人） */
  cashReceipt: CashReceiptDualView;
  /** P2-B 跨实体清分台账月结视图 */
  settlement: InterEntitySettlementView;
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

// ========== P2-C 双口径：记账营收 vs 实收现金（plan_payment_multi_merchant §12）==========

/**
 * 实收现金双口径单行：同一校区既可能作为「记账归属方」也可能作为「实际收款方」。
 * - bookingRevenue：作为记账归属（order/deposit.campusId）收到的钱（含被别人代收的部分）。
 * - cashReceipt：作为实际收款法人（payeeCampusId）账户到账的钱（含代别人收的部分）。
 * - net = cashReceipt - bookingRevenue：>0 该校区多收了（代别人收，应付出去）；<0 被别人代收（别人欠它）。
 */
export interface CashReceiptRow {
  campusId: string;
  campusName: string;
  bookingRevenue: number;
  cashReceipt: number;
  net: number;
}

export interface CashReceiptDualView {
  /** 记账营收总额（按 order.campusId）；与 totalCash 必然相等（同一批 Payment 仅归属维度不同） */
  totalBooking: number;
  /** 实收现金总额（按 payeeCampusId） */
  totalCash: number;
  rows: CashReceiptRow[];
}

/**
 * 双口径对账视图：取同一批「在账」Payment（status∈{5,10}，排除待支付0/已退20/已关30），
 * 一次按记账校区、一次按实收校区聚合。两口径总额必然相等，逐校区差额（net）即净代收往来。
 *
 * 账实一致（plan §11.2）：payeeCampusId=null 的历史/灰度单视为本校自收（兜底用记账校区），
 * 故当前 prod（payee 全=记账）两口径逐校区相等、net 全 0；体育中心接入真实凭证后才分叉。
 *
 * 时间维度：成功到账时间 successTime ?? reviewTime ?? createdAt（offline 单无 successTime 时兜底）。
 * 走 prisma findMany → 自动继承 RLS 上下文（加盟商仅本 org，super_admin 全见）。
 */
export async function getCashReceiptDualView(filters: FinanceFilters): Promise<CashReceiptDualView> {
  const { range, campusId } = filters;

  // 宽松预过滤减量（三种时间任一落窗即拉取），内存里再按 effectiveTime 精筛
  const where: Record<string, unknown> = {
    status: { in: [5, 10] },
    OR: [
      { successTime: { gte: range.from, lte: range.to } },
      { reviewTime: { gte: range.from, lte: range.to } },
      { createdAt: { gte: range.from, lte: range.to } },
    ],
  };
  if (campusId) {
    // campus 过滤同时覆盖记账方与收款方两侧（任一命中即纳入对账）
    where.AND = [
      {
        OR: [
          { order: { campusId } },
          { deposit: { campusId } },
          { payeeCampusId: campusId },
        ],
      },
    ];
  }

  const payments = await prisma.payment.findMany({
    where,
    select: {
      price: true,
      payeeCampusId: true,
      successTime: true,
      reviewTime: true,
      createdAt: true,
      order: { select: { campusId: true } },
      deposit: { select: { campusId: true } },
    },
  });

  const grouped: Record<string, CashReceiptRow> = {};
  const ensure = (id: string) => {
    if (!grouped[id]) {
      grouped[id] = { campusId: id, campusName: id, bookingRevenue: 0, cashReceipt: 0, net: 0 };
    }
    return grouped[id];
  };

  let totalBooking = 0;
  let totalCash = 0;
  for (const p of payments) {
    const eff = p.successTime ?? p.reviewTime ?? p.createdAt;
    if (eff < range.from || eff > range.to) continue; // effectiveTime 精筛
    const bookingCampus = p.order?.campusId ?? p.deposit?.campusId;
    if (!bookingCampus) continue; // 无记账校区的脏数据跳过
    const payeeCampus = p.payeeCampusId ?? bookingCampus; // null 灰度单兜底自收

    ensure(bookingCampus).bookingRevenue += p.price;
    ensure(payeeCampus).cashReceipt += p.price;
    totalBooking += p.price;
    totalCash += p.price;
  }

  // 补校区名
  const ids = Object.keys(grouped);
  if (ids.length) {
    const campuses = await prisma.campus.findMany({
      where: { id: { in: ids } },
      select: { id: true, name: true },
    });
    for (const c of campuses) if (grouped[c.id]) grouped[c.id].campusName = c.name;
  }

  const rows = Object.values(grouped)
    .map((r) => ({ ...r, net: r.cashReceipt - r.bookingRevenue }))
    .sort((a, b) => b.bookingRevenue - a.bookingRevenue);

  return { totalBooking, totalCash, rows };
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

/** P2-B 跨实体清分台账：某创收/退款对（B 代 A 收 → B 欠 A）按月归集的净往来 */
export interface SettlementPairRow {
  periodMonth: string;
  payeeCampusId: string;
  payeeCampusName: string;
  oweToCampusId: string;
  oweToCampusName: string;
  grossCharge: number; // 代收累计（direction=1）
  grossReversal: number; // 冲销累计（direction=-1）
  netOwed: number; // 净欠 = charge - reversal
}

export interface InterEntitySettlementView {
  rows: SettlementPairRow[];
  totalNetOwed: number;
}

/**
 * 跨实体清分月结视图（plan §14）：把 inter_entity_settlements 按 (periodMonth, 代收方, 记账方) 归集，
 * 净欠 = Σ代收(+1) - Σ冲销(-1)。走 prisma → 自动继承 RLS（加盟商仅本 org）。
 * 账实一致退化期（当前 prod）该表零行 → rows=[]、totalNetOwed=0，UI 显示「无跨法人往来」。
 */
export async function getInterEntitySettlementView(filters: FinanceFilters): Promise<InterEntitySettlementView> {
  const { range, campusId } = filters;
  // 按业务发生期间 periodMonth（写入时取支付成功月/退款冲销月）落窗，而非 createdAt。
  // 否则 5 月支付 6 月延迟回调/重放/补记的台账行 createdAt=6 月，会从 5 月报表漏掉、又污染 6 月月结。
  // periodMonth 为 "YYYY-MM" 字符串，字典序 = 时间序，可直接 gte/lte 比较；
  // 区间端点用 toISOString().slice(0,7) 与写入侧（recordInterEntitySettlement）同口径（UTC 月）保持一致。
  const fromMonth = range.from.toISOString().slice(0, 7);
  const toMonth = range.to.toISOString().slice(0, 7);
  const where: Record<string, unknown> = {
    periodMonth: { gte: fromMonth, lte: toMonth },
  };
  if (campusId) {
    where.OR = [{ payeeCampusId: campusId }, { oweToCampusId: campusId }];
  }

  const settlements = await prisma.interEntitySettlement.findMany({
    where,
    select: { periodMonth: true, payeeCampusId: true, oweToCampusId: true, direction: true, amountCents: true },
  });

  const grouped: Record<string, SettlementPairRow> = {};
  for (const s of settlements) {
    const key = `${s.periodMonth}|${s.payeeCampusId}|${s.oweToCampusId}`;
    if (!grouped[key]) {
      grouped[key] = {
        periodMonth: s.periodMonth,
        payeeCampusId: s.payeeCampusId,
        payeeCampusName: s.payeeCampusId,
        oweToCampusId: s.oweToCampusId,
        oweToCampusName: s.oweToCampusId,
        grossCharge: 0,
        grossReversal: 0,
        netOwed: 0,
      };
    }
    if (s.direction === 1) grouped[key].grossCharge += s.amountCents;
    else grouped[key].grossReversal += s.amountCents;
  }

  // 补校区名
  const campusIds = Array.from(new Set(settlements.flatMap((s) => [s.payeeCampusId, s.oweToCampusId])));
  if (campusIds.length) {
    const campuses = await prisma.campus.findMany({ where: { id: { in: campusIds } }, select: { id: true, name: true } });
    const nameMap: Record<string, string> = {};
    for (const c of campuses) nameMap[c.id] = c.name;
    for (const row of Object.values(grouped)) {
      row.payeeCampusName = nameMap[row.payeeCampusId] ?? row.payeeCampusId;
      row.oweToCampusName = nameMap[row.oweToCampusId] ?? row.oweToCampusId;
    }
  }

  const rows = Object.values(grouped)
    .map((r) => ({ ...r, netOwed: r.grossCharge - r.grossReversal }))
    .sort((a, b) => b.netOwed - a.netOwed);
  const totalNetOwed = rows.reduce((s, r) => s + r.netOwed, 0);

  return { rows, totalNetOwed };
}

export async function getRevenueDaily(filters: FinanceFilters): Promise<RevenueDailyResult> {
  const [kpi, byCampus, trend, cashReceipt, settlement] = await Promise.all([
    getRevenueDailyKPI(filters),
    getRevenueByCampus(filters),
    getRevenueTrendDaily(filters),
    getCashReceiptDualView(filters),
    getInterEntitySettlementView(filters),
  ]);
  return { kpi, byCampus, trend, cashReceipt, settlement };
}
