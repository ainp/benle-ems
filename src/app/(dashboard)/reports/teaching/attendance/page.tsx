"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { HeatmapChart, ReportDataTable, DateRangePicker } from "@/components/reports";
import { useCampusStore } from "@/hooks/use-campus";
import {
  presetToRange, serializeRange, type DateRange, type RangeCompareMode, type RangePreset,
} from "@/lib/date-range";

interface Cell {
  date: string;
  presentCount: number; lateCount: number; leaveCount: number; absentCount: number;
  total: number; attendanceRate: number;
}

export default function AttendanceHeatmapPage() {
  const { campusId } = useCampusStore();
  const [picker, setPicker] = useState<{ preset: RangePreset; range: DateRange | null; compare: RangeCompareMode }>(() => ({
    preset: "thisMonth",
    range: presetToRange("thisMonth"),
    compare: "none",
  }));
  const [cells, setCells] = useState<Cell[]>([]);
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
      const r = await fetch(`/api/reports/teaching/attendance-heatmap?${query}`);
      const json = await r.json();
      if (json.success) setCells(json.data);
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold">出勤热力图</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            按日聚合：到课 / 迟到 / 请假 / 缺课 + 当日出勤率（lessons #138）
          </p>
        </div>
        <DateRangePicker value={picker} onChange={setPicker} />
      </div>

      <HeatmapChart
        title="出勤热力（按日总人次）"
        data={cells.map((c) => ({ date: c.date, value: c.total }))}
        loading={loading}
      />

      <div>
        <h2 className="text-base font-medium mb-3">每日明细</h2>
        <ReportDataTable<Cell>
          rows={cells}
          columns={[
            { key: "date", label: "日期" },
            { key: "presentCount", label: "到课", className: "text-right tabular-nums" },
            { key: "lateCount", label: "迟到", className: "text-right tabular-nums" },
            { key: "leaveCount", label: "请假", className: "text-right tabular-nums" },
            { key: "absentCount", label: "缺课", className: "text-right tabular-nums" },
            { key: "total", label: "总人次", className: "text-right tabular-nums" },
            { key: "attendanceRate", label: "出勤率", className: "text-right tabular-nums", render: (r) => `${r.attendanceRate.toFixed(1)}%` },
          ]}
          loading={loading}
          emptyText="该时段无考勤记录"
        />
      </div>
    </div>
  );
}
