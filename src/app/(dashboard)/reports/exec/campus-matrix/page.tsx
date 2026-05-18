"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { CompareTable, DateRangePicker } from "@/components/reports";
import {
  presetToRange, serializeRange, type DateRange, type RangeCompareMode, type RangePreset,
} from "@/lib/date-range";

interface Row {
  campusId: string; campusName: string;
  reconciledRevenue: number; reconciledCount: number;
  inFlightAmount: number; activeStudentCount: number;
  monthPeriodsConsumed: number; renewOrderRate: number;
}

const yuan = (cents: number) => `¥${(cents / 100).toLocaleString("zh-CN", { maximumFractionDigits: 0 })}`;

export default function CampusMatrixPage() {
  const [picker, setPicker] = useState<{ preset: RangePreset; range: DateRange | null; compare: RangeCompareMode }>(() => ({
    preset: "thisMonth",
    range: presetToRange("thisMonth"),
    compare: "none",
  }));
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);

  const query = useMemo(() => {
    if (!picker.range) return null;
    const { from, to } = serializeRange(picker.range);
    return new URLSearchParams({ from, to }).toString();
  }, [picker.range]);

  const load = useCallback(async () => {
    if (!query) return;
    setLoading(true);
    try {
      const r = await fetch(`/api/reports/exec/campus-matrix?${query}`);
      const json = await r.json();
      if (json.success) setRows(json.data);
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold">校区对比矩阵</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            所有营业校区 × 6 个核心 KPI 横向对比
          </p>
        </div>
        <DateRangePicker value={picker} onChange={setPicker} />
      </div>

      <CompareTable
        rows={rows.map((r) => ({
          name: r.campusName,
          metrics: {
            reconciledRevenue: r.reconciledRevenue,
            reconciledCount: r.reconciledCount,
            inFlightAmount: r.inFlightAmount,
            activeStudentCount: r.activeStudentCount,
            monthPeriodsConsumed: r.monthPeriodsConsumed,
            renewOrderRate: r.renewOrderRate,
          },
        }))}
        columns={[
          { key: "reconciledRevenue", label: "已对账营收", fmt: (v) => yuan(v) },
          { key: "reconciledCount", label: "成单数" },
          { key: "inFlightAmount", label: "在途资金", fmt: (v) => yuan(v) },
          { key: "activeStudentCount", label: "在读学生" },
          { key: "monthPeriodsConsumed", label: "课消" },
          { key: "renewOrderRate", label: "续费率(%)", fmt: (v) => `${v.toFixed(1)}` },
        ]}
        loading={loading}
      />
    </div>
  );
}
