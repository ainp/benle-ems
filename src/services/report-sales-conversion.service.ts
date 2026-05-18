/**
 * W3.3 续费率分析 + W3.4 到访转化率。
 *
 * 续费率口径（lessons #161）：
 *   renewRate = renewOrderCount / (newOrderCount + renewOrderCount)
 *   学生覆盖率 = distinct(renewStudentId) / distinct(allPayingStudentId)
 *
 * 到访转化率口径：
 *   conversionRate = (Visit 后 30 天内同 studentId 有 Order status≥5) / 总到访
 *   平均转化天数 = avg(Order.payTime - Visit.visitedTime)（按转化的）
 */

import { prisma } from "@/lib/prisma";
import type { DateRange } from "@/lib/date-range";
import { loadVisitDataset, firstConvertedWithin } from "./_shared/visit-conversion";

// ============== W3.3 续费率分析 ==============

export interface RenewRateResult {
  newOrderCount: number;
  newOrderAmount: number;
  renewOrderCount: number;
  renewOrderAmount: number;
  renewOrderRate: number;
  newStudentCount: number;
  renewStudentCount: number;
  renewStudentRate: number;
}

export async function getRenewRate(range: DateRange, campusId?: string): Promise<RenewRateResult> {
  const where: Record<string, unknown> = {
    deletedAt: null,
    status: { in: [5, 10, 20] },
    payTime: { gte: range.from, lte: range.to },
  };
  if (campusId) where.campusId = campusId;

  const [newAgg, renewAgg, newStudents, renewStudents] = await Promise.all([
    prisma.order.aggregate({
      where: { ...where, businessType: "new" },
      _sum: { payPrice: true },
      _count: true,
    }),
    prisma.order.aggregate({
      where: { ...where, businessType: "renew" },
      _sum: { payPrice: true },
      _count: true,
    }),
    prisma.order.findMany({
      where: { ...where, businessType: "new" },
      select: { studentId: true },
      distinct: ["studentId"],
    }),
    prisma.order.findMany({
      where: { ...where, businessType: "renew" },
      select: { studentId: true },
      distinct: ["studentId"],
    }),
  ]);

  const newCount = newAgg._count;
  const renewCount = renewAgg._count;
  const renewOrderRate = newCount + renewCount > 0 ? (renewCount / (newCount + renewCount)) * 100 : 0;

  const newStudentSet = new Set(newStudents.map((s) => s.studentId));
  const renewStudentSet = new Set(renewStudents.map((s) => s.studentId));
  const allPaying = new Set([...newStudentSet, ...renewStudentSet]).size;
  const renewStudentRate = allPaying > 0 ? (renewStudentSet.size / allPaying) * 100 : 0;

  return {
    newOrderCount: newCount,
    newOrderAmount: newAgg._sum.payPrice ?? 0,
    renewOrderCount: renewCount,
    renewOrderAmount: renewAgg._sum.payPrice ?? 0,
    renewOrderRate,
    newStudentCount: newStudentSet.size,
    renewStudentCount: renewStudentSet.size,
    renewStudentRate,
  };
}

// ============== P2.2 续费率按 CourseCategory 拆分 ==============

export interface RenewRateByCategoryRow {
  categoryId: string;
  categoryName: string;
  newItemCount: number;
  newItemAmount: number;
  renewItemCount: number;
  renewItemAmount: number;
  renewItemRate: number;
}

/**
 * 按品类拆分续费率（OrderItem 级聚合，区别于上面 Order 级总体续费率）。
 * 跨品类订单时，每个 item 单独归到所属 CourseCategory。
 */
export async function getRenewRateByCategory(range: DateRange, campusId?: string): Promise<RenewRateByCategoryRow[]> {
  const items = await prisma.orderItem.findMany({
    where: {
      order: {
        deletedAt: null,
        status: { in: [5, 10, 20] },
        payTime: { gte: range.from, lte: range.to },
        ...(campusId ? { campusId } : {}),
        businessType: { in: ["new", "renew"] },
      },
    },
    select: {
      payPrice: true,
      order: { select: { businessType: true } },
      sku: { select: { course: { select: { category: { select: { id: true, name: true } } } } } },
    },
  });

  const map = new Map<string, RenewRateByCategoryRow>();
  for (const it of items) {
    const cat = it.sku?.course?.category;
    if (!cat) continue;
    let row = map.get(cat.id);
    if (!row) {
      row = { categoryId: cat.id, categoryName: cat.name, newItemCount: 0, newItemAmount: 0, renewItemCount: 0, renewItemAmount: 0, renewItemRate: 0 };
      map.set(cat.id, row);
    }
    if (it.order.businessType === "renew") {
      row.renewItemCount++;
      row.renewItemAmount += it.payPrice;
    } else {
      row.newItemCount++;
      row.newItemAmount += it.payPrice;
    }
  }
  for (const r of map.values()) {
    const total = r.newItemCount + r.renewItemCount;
    r.renewItemRate = total > 0 ? (r.renewItemCount / total) * 100 : 0;
  }
  return Array.from(map.values()).sort((a, b) => b.newItemAmount + b.renewItemAmount - (a.newItemAmount + a.renewItemAmount));
}

// ============== W3.4 到访转化率 ==============

export interface VisitConversionResult {
  visitCount: number;
  validVisitCount: number;
  convertedCount: number;
  conversionRate: number;
  avgConvertDays: number | null;
}

export async function getVisitConversion(range: DateRange, campusId?: string): Promise<VisitConversionResult> {
  const { visits, ordersByStudent } = await loadVisitDataset(range, campusId);
  if (visits.length === 0) {
    return { visitCount: 0, validVisitCount: 0, convertedCount: 0, conversionRate: 0, avgConvertDays: null };
  }

  let converted = 0;
  let validVisits = 0;
  let totalConvertDays = 0;
  for (const v of visits) {
    if (v.validTurn) validVisits++;
    const matched = firstConvertedWithin(v.visitedTime, ordersByStudent.get(v.studentId) ?? []);
    if (matched) {
      converted++;
      totalConvertDays += (matched.getTime() - v.visitedTime.getTime()) / (24 * 3600 * 1000);
    }
  }

  return {
    visitCount: visits.length,
    validVisitCount: validVisits,
    convertedCount: converted,
    conversionRate: (converted / visits.length) * 100,
    avgConvertDays: converted > 0 ? totalConvertDays / converted : null,
  };
}
