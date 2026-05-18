/**
 * P2.5 到访转化按来源 / 销售拆分（W3.4 getVisitConversion 的细分）。
 *
 * 30 天窗口内 Visit → Order(status>=5) 转化。
 * source 来自 Visit.questionnaire.source（JSON 字段）。
 * sales 来自 Visit.createdById（创建到访记录的销售）。
 *
 * 复用 services/_shared/visit-conversion.ts 的口径 helper。
 */

import type { DateRange } from "@/lib/date-range";
import { loadVisitDataset, isConvertedWithin, type VisitDataset } from "./_shared/visit-conversion";
import { loadUserNameMap } from "./_shared/user-name-map";

export interface VisitBreakdownRow {
  key: string;
  label: string;
  visitCount: number;
  convertedCount: number;
  conversionRate: number;
}

function groupRows(dataset: VisitDataset, keyOf: (v: VisitDataset["visits"][number]) => string) {
  const groups = new Map<string, { visitCount: number; convertedCount: number }>();
  for (const v of dataset.visits) {
    const key = keyOf(v);
    let g = groups.get(key);
    if (!g) {
      g = { visitCount: 0, convertedCount: 0 };
      groups.set(key, g);
    }
    g.visitCount++;
    if (isConvertedWithin(v.visitedTime, dataset.ordersByStudent.get(v.studentId) ?? [])) g.convertedCount++;
  }
  return groups;
}

export async function getVisitConversionBySource(range: DateRange, campusId?: string): Promise<VisitBreakdownRow[]> {
  const dataset = await loadVisitDataset(range, campusId);
  const groups = groupRows(dataset, (v) => {
    if (typeof v.questionnaire === "object" && v.questionnaire !== null) {
      return String((v.questionnaire as Record<string, unknown>).source ?? "未填写");
    }
    return "未填写";
  });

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
  const dataset = await loadVisitDataset(range, campusId);
  const groups = groupRows(dataset, (v) => v.createdById ?? "unknown");

  const userIds = Array.from(groups.keys()).filter((k) => k !== "unknown");
  const nameMap = await loadUserNameMap(userIds);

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
