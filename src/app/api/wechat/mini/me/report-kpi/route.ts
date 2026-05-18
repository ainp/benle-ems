/**
 * GET /api/wechat/mini/me/report-kpi
 * 小程序工作台首屏报表 KPI（独立于 /me/workbench，前端可并发请求避免阻塞）。
 *
 * 角色分发：
 *   sales        → getSalesDashboard（跨绑定校区累加，与 lessons #154 销售 badge 同模式）
 *   teacher      → getTeachingDashboard（首绑定校区）
 *   finance      → 今日营收 KPI（首绑定校区）
 *   campus_admin → 今日营收 KPI
 *   super_admin  → 今日营收 KPI（全公司）
 *   parent/默认  → kind=null，前端不渲染 KPI 卡
 */

import { NextRequest } from "next/server";
import { withMiniAuth, type MiniAuthContext } from "@/lib/mini-auth";
import { success, error } from "@/lib/api-response";
import { getSalesDashboard, type SalesDashboardResult } from "@/services/report-sales.service";
import { getTeachingDashboard } from "@/services/report-teaching.service";
import { getRevenueDailyKPI } from "@/services/report-finance.service";
import { startOfTodayShanghai } from "@/lib/date-utils";
import { ROLES } from "@/lib/permissions";

function emptySales(): SalesDashboardResult {
  return {
    unfollowedTotal: 0,
    newLeadsToday: 0,
    visitsToday: 0,
    visitsThisMonth: 0,
    monthRevenue: { newCount: 0, newAmount: 0, renewCount: 0, renewAmount: 0 },
  };
}

function mergeSales(a: SalesDashboardResult, b: SalesDashboardResult): SalesDashboardResult {
  return {
    unfollowedTotal: a.unfollowedTotal + b.unfollowedTotal,
    newLeadsToday: a.newLeadsToday + b.newLeadsToday,
    visitsToday: a.visitsToday + b.visitsToday,
    visitsThisMonth: a.visitsThisMonth + b.visitsThisMonth,
    monthRevenue: {
      newCount: a.monthRevenue.newCount + b.monthRevenue.newCount,
      newAmount: a.monthRevenue.newAmount + b.monthRevenue.newAmount,
      renewCount: a.monthRevenue.renewCount + b.monthRevenue.renewCount,
      renewAmount: a.monthRevenue.renewAmount + b.monthRevenue.renewAmount,
    },
  };
}

async function handleGet(_request: NextRequest, ctx: MiniAuthContext) {
  try {
    if (ctx.userType !== "staff") {
      return success({ kind: null as null });
    }

    if (ctx.roles.includes(ROLES.SALES)) {
      const perCampus = ctx.campusIds.length
        ? await Promise.all(ctx.campusIds.map((cid) => getSalesDashboard({ salesUserId: ctx.userId, campusId: cid })))
        : [await getSalesDashboard({ salesUserId: ctx.userId })];
      const merged = perCampus.reduce(mergeSales, emptySales());
      return success({ kind: "sales", kpi: merged });
    }

    if (ctx.roles.includes(ROLES.TEACHER)) {
      const kpi = await getTeachingDashboard({ teacherUserId: ctx.userId, campusId: ctx.campusIds[0] });
      return success({ kind: "teacher", kpi });
    }

    const isAdminLike =
      ctx.roles.includes(ROLES.FINANCE) ||
      ctx.roles.includes(ROLES.CAMPUS_ADMIN) ||
      ctx.roles.includes(ROLES.SUPER_ADMIN);
    if (isAdminLike) {
      const todayStart = startOfTodayShanghai();
      const todayEnd = new Date(todayStart.getTime() + 86_400_000 - 1);
      const kpi = await getRevenueDailyKPI({
        range: { from: todayStart, to: todayEnd },
        campusId: ctx.campusIds[0],
      });
      return success({ kind: "finance", kpi });
    }

    return success({ kind: null as null });
  } catch (e) {
    console.error("[/me/report-kpi] 失败:", e);
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "查询失败", 500);
  }
}

export const GET = withMiniAuth(handleGet);
