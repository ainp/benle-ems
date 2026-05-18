"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { CalendarCheck, TrendingUp } from "lucide-react";
import { StatCard, DateRangePicker } from "@/components/reports";
import { useCampusStore } from "@/hooks/use-campus";
import {
  presetToRange, serializeRange, type DateRange, type RangeCompareMode, type RangePreset,
} from "@/lib/date-range";

interface Resp {
  visitCount: number;
  validVisitCount: number;
  convertedCount: number;
  conversionRate: number;
  avgConvertDays: number | null;
}

export default function VisitConversionPage() {
  const { campusId } = useCampusStore();
  const [picker, setPicker] = useState<{ preset: RangePreset; range: DateRange | null; compare: RangeCompareMode }>(() => ({
    preset: "thisMonth",
    range: presetToRange("thisMonth"),
    compare: "none",
  }));
  const [data, setData] = useState<Resp | null>(null);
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
      const r = await fetch(`/api/reports/sales/visit-conversion?${query}`);
      const json = await r.json();
      if (json.success) setData(json.data);
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold">到访转化率</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Visit → Order（status≥5）在 30 天窗口内成交比例；参考中金 K12 模型，行业 10%-30% 为基准
          </p>
        </div>
        <DateRangePicker value={picker} onChange={setPicker} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="总到访" value={data ? data.visitCount : "—"} hint={data ? `有效到访 ${data.validVisitCount}` : ""} icon={CalendarCheck} loading={loading} />
        <StatCard label="30 天内转化" value={data ? data.convertedCount : "—"} icon={TrendingUp} loading={loading} />
        <StatCard label="转化率" value={data ? `${data.conversionRate.toFixed(1)}%` : "—"} hint="行业 10%-30%" loading={loading} />
        <StatCard label="平均转化天数" value={data && data.avgConvertDays !== null ? data.avgConvertDays.toFixed(1) : "—"} unit="天" loading={loading} />
      </div>
    </div>
  );
}
