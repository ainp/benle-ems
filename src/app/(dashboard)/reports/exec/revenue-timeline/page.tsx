"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { TrendChart, DateRangePicker } from "@/components/reports";
import { useCampusStore } from "@/hooks/use-campus";
import {
  presetToRange, serializeRange, type DateRange, type RangeCompareMode, type RangePreset,
} from "@/lib/date-range";

interface Point { month: string; earned: number; }

export default function RevenueTimelinePage() {
  const { campusId } = useCampusStore();
  const [picker, setPicker] = useState<{ preset: RangePreset; range: DateRange | null; compare: RangeCompareMode }>(() => ({
    preset: "thisYear",
    range: presetToRange("thisYear"),
    compare: "none",
  }));
  const [points, setPoints] = useState<Point[]>([]);
  const [loading, setLoading] = useState(true);

  const query = useMemo(() => {
    if (!picker.range) return null;
    const { from, to } = serializeRange(picker.range);
    const p = new URLSearchParams({ from, to });
    if (campusId) p.set("campusId", campusId);
    return p.toString();
  }, [picker.range, campusId]);

  const load = useCallback(async () => {
    if (!query) return;
    setLoading(true);
    try {
      const r = await fetch(`/api/reports/exec/revenue-timeline?${query}`);
      const json = await r.json();
      if (json.success) setPoints(json.data);
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold">收入确认时间线</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            按月聚合「已通过考勤消耗」对应的真实收入（ClassHourLedger ATTENDANCE × unitPrice）
          </p>
        </div>
        <DateRangePicker value={picker} onChange={setPicker} />
      </div>

      <TrendChart
        title="真实收入（元）— 按月"
        data={points.map((p) => ({ date: p.month.slice(5), value: p.earned / 100 }))}
        height={300}
        loading={loading}
      />
    </div>
  );
}
