/**
 * 共享 helper：到访 → 订单 30 天转化窗口。
 *
 * 收敛两份完全等价的实现：
 *   - report-sales-conversion.service.ts getVisitConversion（总体）
 *   - report-sales-visit-breakdown.service.ts getVisitConversionBy*（拆分）
 *
 * 单一窗口 / 单一 order 候选构造 / 单一命中判定，避免未来口径分歧。
 */

import { prisma } from "@/lib/prisma";
import type { DateRange } from "@/lib/date-range";

export const CONVERT_WINDOW_DAYS = 30;

export interface VisitData {
  studentId: string;
  visitedTime: Date;
  questionnaire: unknown;
  createdById: string | null;
  validTurn: boolean;
}

export interface VisitDataset {
  visits: VisitData[];
  /** studentId → 该学生 status>=5 订单的 payTime 数组（asc） */
  ordersByStudent: Map<string, Date[]>;
}

/**
 * 同时加载 visits + 同学生历史 status>=5 订单 payTime 数组。
 * 仅"该 visit 之后 30 天内"才计入转化，order 时间窗在判定函数中再卡。
 */
export async function loadVisitDataset(range: DateRange, campusId?: string): Promise<VisitDataset> {
  const visits = await prisma.visit.findMany({
    where: {
      deletedAt: null,
      visitedTime: { gte: range.from, lte: range.to },
      ...(campusId ? { campusId } : {}),
    },
    select: { studentId: true, visitedTime: true, questionnaire: true, createdById: true, validTurn: true },
  });
  if (visits.length === 0) return { visits: [], ordersByStudent: new Map() };

  const studentIds = Array.from(new Set(visits.map((v) => v.studentId)));
  // 性能优化（Efficiency F4）：order payTime 收紧到 [最早 visit, 最晚 visit + 30 天]
  let minVisitTime = visits[0].visitedTime.getTime();
  let maxVisitTime = minVisitTime;
  for (const v of visits) {
    const t = v.visitedTime.getTime();
    if (t < minVisitTime) minVisitTime = t;
    if (t > maxVisitTime) maxVisitTime = t;
  }
  const payTimeUpper = new Date(maxVisitTime + CONVERT_WINDOW_DAYS * 24 * 3600 * 1000);

  const orders = await prisma.order.findMany({
    where: {
      studentId: { in: studentIds },
      status: { in: [5, 10, 20] },
      deletedAt: null,
      payTime: { gte: new Date(minVisitTime), lte: payTimeUpper },
    },
    select: { studentId: true, payTime: true },
    orderBy: { payTime: "asc" },
  });

  const ordersByStudent = new Map<string, Date[]>();
  for (const o of orders) {
    if (!o.payTime) continue;
    const list = ordersByStudent.get(o.studentId) ?? [];
    list.push(o.payTime);
    ordersByStudent.set(o.studentId, list);
  }
  return { visits, ordersByStudent };
}

/** 命中 [visit, visit+30d] 窗口内任一 order */
export function isConvertedWithin(visitTime: Date, candidates: Date[]): boolean {
  const t = visitTime.getTime();
  const winEnd = t + CONVERT_WINDOW_DAYS * 24 * 3600 * 1000;
  return candidates.some((d) => {
    const dt = d.getTime();
    return dt >= t && dt <= winEnd;
  });
}

/** 命中并返回首笔 order 的 payTime，未命中返回 undefined（用于平均转化天数） */
export function firstConvertedWithin(visitTime: Date, candidates: Date[]): Date | undefined {
  const t = visitTime.getTime();
  const winEnd = t + CONVERT_WINDOW_DAYS * 24 * 3600 * 1000;
  return candidates.find((d) => {
    const dt = d.getTime();
    return dt >= t && dt <= winEnd;
  });
}
