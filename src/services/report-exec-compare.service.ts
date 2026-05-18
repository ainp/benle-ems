/**
 * P2.4 校区对比同比环比 — 包装 W4.2 getCampusMatrix。
 *
 * 双查询并发：current range + compare range（按 yoy/mom/wow 偏移）；
 * 按 campusId 拼接 prev 字段 + 计算 delta 百分比（curr-prev / prev × 100）。
 * 边界：prev=0 时 delta=null（避免除零；curr=0 显示 0%）。
 */

import { getCampusMatrix, type CampusMatrixRow } from "./report-exec.service";
import { compareOf, type DateRange, type RangeCompareMode } from "@/lib/date-range";

export interface CampusMatrixDelta {
  reconciledRevenuePct: number | null;
  reconciledCountPct: number | null;
  inFlightAmountPct: number | null;
  activeStudentCountPct: number | null;
  monthPeriodsConsumedPct: number | null;
  renewOrderRatePct: number | null;
}

export interface CampusMatrixRowWithCompare extends CampusMatrixRow {
  prev?: Partial<CampusMatrixRow>;
  delta?: CampusMatrixDelta;
}

function pct(curr: number, prev: number): number | null {
  if (prev === 0) return curr === 0 ? 0 : null;
  return ((curr - prev) / prev) * 100;
}

export async function getCampusMatrixWithCompare(
  range: DateRange,
  compareMode: RangeCompareMode,
): Promise<CampusMatrixRowWithCompare[]> {
  const compareRange = compareOf(compareMode, range);
  const [current, previous] = await Promise.all([
    getCampusMatrix(range),
    compareRange ? getCampusMatrix(compareRange) : Promise.resolve([] as CampusMatrixRow[]),
  ]);

  if (!compareRange) return current.map((r) => ({ ...r }));

  const prevMap = new Map(previous.map((p) => [p.campusId, p]));
  return current.map((r) => {
    const p = prevMap.get(r.campusId);
    if (!p) return { ...r };
    return {
      ...r,
      prev: {
        reconciledRevenue: p.reconciledRevenue,
        reconciledCount: p.reconciledCount,
        inFlightAmount: p.inFlightAmount,
        activeStudentCount: p.activeStudentCount,
        monthPeriodsConsumed: p.monthPeriodsConsumed,
        renewOrderRate: p.renewOrderRate,
      },
      delta: {
        reconciledRevenuePct: pct(r.reconciledRevenue, p.reconciledRevenue),
        reconciledCountPct: pct(r.reconciledCount, p.reconciledCount),
        inFlightAmountPct: pct(r.inFlightAmount, p.inFlightAmount),
        activeStudentCountPct: pct(r.activeStudentCount, p.activeStudentCount),
        monthPeriodsConsumedPct: pct(r.monthPeriodsConsumed, p.monthPeriodsConsumed),
        renewOrderRatePct: pct(r.renewOrderRate, p.renewOrderRate),
      },
    };
  });
}
