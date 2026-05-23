/**
 * 销售报表层（W3.1-W3.4）。
 *
 * 行级过滤：
 * - sales 角色：salesUserId 强制为 ctx.userId（只看自己）
 * - campus_admin / super_admin：salesUserId 可空（看全部）
 *
 * 复用现有：
 * - lead-board.service.getLeadBoardCounts —— 销售看板线索计数（lessons #155）
 * - Order.businessType new/renew —— 招新 vs 续费拆分（lessons #161）
 */

import { prisma } from "@/lib/prisma";
import { getLeadBoardCounts } from "./lead-board.service";
import { startOfTodayShanghai } from "@/lib/date-utils";
import type { DateRange } from "@/lib/date-range";
import type { OrgScopeInput } from "@/lib/org-scope";

export interface SalesFilters {
  /** sales 角色强制传 ctx.userId；其他角色 undefined 表示看全部 */
  salesUserId?: string;
  /** 校区过滤；undefined = 看全部可见校区 */
  campusId?: string;
  /** M2.5：组织范围（调用方从 ctx 派生）；批 5 报表线接入后此字段必填 */
  orgScope?: OrgScopeInput;
}

// ============== 销售工作台 ==============

export interface SalesDashboardResult {
  unfollowedTotal: number;
  newLeadsToday: number;
  visitsToday: number;
  visitsThisMonth: number;
  monthRevenue: {
    newCount: number;
    newAmount: number;
    renewCount: number;
    renewAmount: number;
  };
}

export async function getSalesDashboard(filters: SalesFilters): Promise<SalesDashboardResult> {
  const { salesUserId, campusId, orgScope } = filters;
  // 兜底：调用方未传 orgScope 时，默认看全部（与 v1 行为一致）；批 5 报表线接入后所有调用方都会显式传
  const effectiveOrgScope: OrgScopeInput = orgScope ?? { orgIds: [], orgScopeAll: true };
  const todayStart = startOfTodayShanghai();
  const monthStart = new Date(todayStart);
  monthStart.setDate(1);

  const visitTeacherFilter = salesUserId ? { OR: [{ createdById: salesUserId }, { lead: { salesUserId } }] } : {};
  const orderSellerFilter = salesUserId ? { sellerId: salesUserId } : {};
  const campusOrderFilter = campusId ? { campusId } : {};
  const campusVisitFilter = campusId ? { campusId } : {};

  // 适配 lead-board.service 的 campusId 必填要求：super_admin 无 campusId 时查全部
  let leadCampusFilter: string | string[];
  if (campusId) leadCampusFilter = campusId;
  else {
    const allCampuses = await prisma.campus.findMany({ select: { id: true } });
    leadCampusFilter = allCampuses.map((c) => c.id);
  }

  const [leadCounts, visitsTodayCount, visitsMonthCount, newOrderStats, renewOrderStats] = await Promise.all([
    getLeadBoardCounts({ campusId: leadCampusFilter, salesUserId: salesUserId ?? null, orgScope: effectiveOrgScope }).catch(() => ({
      unfollowedTotal: 0,
      newLeadsToday: 0,
      unfollowedByType: { overdueFirstTouch: 0, overdueFollowUp: 0, explicitUntouched: 0 },
    })),
    prisma.visit.count({
      where: { ...campusVisitFilter, ...visitTeacherFilter, deletedAt: null, visitedTime: { gte: todayStart } },
    }),
    prisma.visit.count({
      where: { ...campusVisitFilter, ...visitTeacherFilter, deletedAt: null, visitedTime: { gte: monthStart } },
    }),
    prisma.order.aggregate({
      where: {
        ...campusOrderFilter,
        ...orderSellerFilter,
        deletedAt: null,
        businessType: "new",
        status: { in: [5, 10, 20] },
        payTime: { gte: monthStart },
      },
      _sum: { payPrice: true },
      _count: true,
    }),
    prisma.order.aggregate({
      where: {
        ...campusOrderFilter,
        ...orderSellerFilter,
        deletedAt: null,
        businessType: "renew",
        status: { in: [5, 10, 20] },
        payTime: { gte: monthStart },
      },
      _sum: { payPrice: true },
      _count: true,
    }),
  ]);

  return {
    unfollowedTotal: leadCounts.unfollowedTotal,
    newLeadsToday: leadCounts.newLeadsToday,
    visitsToday: visitsTodayCount,
    visitsThisMonth: visitsMonthCount,
    monthRevenue: {
      newCount: newOrderStats._count,
      newAmount: newOrderStats._sum.payPrice ?? 0,
      renewCount: renewOrderStats._count,
      renewAmount: renewOrderStats._sum.payPrice ?? 0,
    },
  };
}

// ============== 线索漏斗（W3.2 第一张表）==============

export interface LeadFunnelStage {
  stage: number;
  label: string;
  count: number;
}

const STAGE_LABELS: Record<number, string> = {
  0: "未跟进", 1: "初次沟通", 2: "需求确认", 3: "方案报价",
  4: "协商谈判", 5: "到访体验", 6: "已转化", 7: "已流失",
};

export async function getLeadFunnel(filters: SalesFilters): Promise<LeadFunnelStage[]> {
  const { salesUserId, campusId } = filters;
  const where: Record<string, unknown> = { deletedAt: null };
  if (campusId) where.campusId = campusId;
  if (salesUserId) where.salesUserId = salesUserId;

  const rows = await prisma.lead.groupBy({
    by: ["followUpProgress"],
    where,
    _count: true,
  });
  const map = new Map(rows.map((r) => [r.followUpProgress, r._count]));
  return Object.keys(STAGE_LABELS).map((k) => {
    const stage = Number(k);
    return { stage, label: STAGE_LABELS[stage], count: map.get(stage) ?? 0 };
  });
}

// ============== 销售业绩榜（W3.2 第二张表）==============

export interface SalesLeaderboardRow {
  sellerId: string;
  sellerName: string;
  newCount: number;
  newAmount: number;
  renewCount: number;
  renewAmount: number;
  totalCount: number;
  totalAmount: number;
  arpu: number;
}

export async function getSalesLeaderboard(range: DateRange, campusId?: string): Promise<SalesLeaderboardRow[]> {
  const where: Record<string, unknown> = {
    deletedAt: null,
    status: { in: [5, 10, 20] },
    payTime: { gte: range.from, lte: range.to },
    sellerId: { not: null },
  };
  if (campusId) where.campusId = campusId;

  const rows = await prisma.order.groupBy({
    by: ["sellerId", "businessType"],
    where,
    _sum: { payPrice: true },
    _count: true,
  });

  const sellerIds = Array.from(new Set(rows.map((r) => r.sellerId).filter((id): id is string => !!id)));
  const sellers = sellerIds.length
    ? await prisma.user.findMany({ where: { id: { in: sellerIds } }, select: { id: true, nickname: true, username: true } })
    : [];
  const nameMap = Object.fromEntries(sellers.map((u) => [u.id, u.nickname ?? u.username ?? u.id]));

  const grouped: Record<string, SalesLeaderboardRow> = {};
  for (const r of rows) {
    if (!r.sellerId) continue;
    const k = r.sellerId;
    if (!grouped[k]) {
      grouped[k] = {
        sellerId: k, sellerName: nameMap[k] ?? k,
        newCount: 0, newAmount: 0, renewCount: 0, renewAmount: 0,
        totalCount: 0, totalAmount: 0, arpu: 0,
      };
    }
    if (r.businessType === "renew") {
      grouped[k].renewCount += r._count;
      grouped[k].renewAmount += r._sum.payPrice ?? 0;
    } else {
      grouped[k].newCount += r._count;
      grouped[k].newAmount += r._sum.payPrice ?? 0;
    }
    grouped[k].totalCount += r._count;
    grouped[k].totalAmount += r._sum.payPrice ?? 0;
  }
  // ARPU = totalAmount / totalCount（客单价口径，参考中金 K12 模型）
  for (const row of Object.values(grouped)) {
    row.arpu = row.totalCount > 0 ? Math.round(row.totalAmount / row.totalCount) : 0;
  }
  return Object.values(grouped).sort((a, b) => b.totalAmount - a.totalAmount);
}
