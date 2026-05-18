/**
 * P2.5 到访转化按来源 / 销售拆分（W3.4 getVisitConversion 的细分）。
 *
 * 30 天窗口内 Visit → Order(status>=5) 转化。
 * source 来自 Visit.questionnaire.source（JSON 字段）。
 * sales 来自 Visit.createdById（创建到访记录的销售）。
 */

import { prisma } from "@/lib/prisma";
import type { DateRange } from "@/lib/date-range";

const CONVERT_WINDOW_DAYS = 30;

export interface VisitBreakdownRow {
  key: string;
  label: string;
  visitCount: number;
  convertedCount: number;
  conversionRate: number;
}

type VisitData = {
  studentId: string;
  visitedTime: Date;
  questionnaire: unknown;
  createdById: string | null;
};

async function loadVisitsAndOrderMap(range: DateRange, campusId?: string) {
  const visits = await prisma.visit.findMany({
    where: {
      deletedAt: null,
      visitedTime: { gte: range.from, lte: range.to },
      ...(campusId ? { campusId } : {}),
    },
    select: { studentId: true, visitedTime: true, questionnaire: true, createdById: true },
  });
  if (visits.length === 0) return { visits: [] as VisitData[], firstOrderByStudent: new Map<string, Date[]>() };

  const studentIds = Array.from(new Set(visits.map((v) => v.studentId)));
  const orders = await prisma.order.findMany({
    where: {
      studentId: { in: studentIds },
      status: { in: [5, 10, 20] },
      deletedAt: null,
      payTime: { not: null },
    },
    select: { studentId: true, payTime: true },
    orderBy: { payTime: "asc" },
  });

  const firstOrderByStudent = new Map<string, Date[]>();
  for (const o of orders) {
    if (!o.payTime) continue;
    const list = firstOrderByStudent.get(o.studentId) ?? [];
    list.push(o.payTime);
    firstOrderByStudent.set(o.studentId, list);
  }
  return { visits, firstOrderByStudent };
}

function isConverted(visitTime: Date, candidates: Date[]): boolean {
  const t = visitTime.getTime();
  const winEnd = t + CONVERT_WINDOW_DAYS * 24 * 3600 * 1000;
  return candidates.some((d) => d.getTime() >= t && d.getTime() <= winEnd);
}

export async function getVisitConversionBySource(range: DateRange, campusId?: string): Promise<VisitBreakdownRow[]> {
  const { visits, firstOrderByStudent } = await loadVisitsAndOrderMap(range, campusId);
  const groups = new Map<string, { visitCount: number; convertedCount: number }>();

  for (const v of visits) {
    const source =
      typeof v.questionnaire === "object" && v.questionnaire !== null
        ? String((v.questionnaire as Record<string, unknown>).source ?? "未填写")
        : "未填写";
    let g = groups.get(source);
    if (!g) {
      g = { visitCount: 0, convertedCount: 0 };
      groups.set(source, g);
    }
    g.visitCount++;
    if (isConverted(v.visitedTime, firstOrderByStudent.get(v.studentId) ?? [])) g.convertedCount++;
  }

  return Array.from(groups.entries())
    .map(([key, g]) => ({
      key,
      label: key,
      visitCount: g.visitCount,
      convertedCount: g.convertedCount,
      conversionRate: g.visitCount > 0 ? (g.convertedCount / g.visitCount) * 100 : 0,
    }))
    .sort((a, b) => b.visitCount - a.visitCount);
}

export async function getVisitConversionBySales(range: DateRange, campusId?: string): Promise<VisitBreakdownRow[]> {
  const { visits, firstOrderByStudent } = await loadVisitsAndOrderMap(range, campusId);
  const groups = new Map<string, { visitCount: number; convertedCount: number }>();

  for (const v of visits) {
    const key = v.createdById ?? "unknown";
    let g = groups.get(key);
    if (!g) {
      g = { visitCount: 0, convertedCount: 0 };
      groups.set(key, g);
    }
    g.visitCount++;
    if (isConverted(v.visitedTime, firstOrderByStudent.get(v.studentId) ?? [])) g.convertedCount++;
  }

  const userIds = Array.from(groups.keys()).filter((k) => k !== "unknown");
  const users = userIds.length
    ? await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, nickname: true, username: true } })
    : [];
  const nameMap = Object.fromEntries(users.map((u) => [u.id, u.nickname ?? u.username ?? u.id]));

  return Array.from(groups.entries())
    .map(([key, g]) => ({
      key,
      label: key === "unknown" ? "未关联销售" : nameMap[key] ?? key,
      visitCount: g.visitCount,
      convertedCount: g.convertedCount,
      conversionRate: g.visitCount > 0 ? (g.convertedCount / g.visitCount) * 100 : 0,
    }))
    .sort((a, b) => b.visitCount - a.visitCount);
}
