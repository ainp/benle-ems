"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import { ReportDataTable, DateRangePicker } from "@/components/reports";
import {
  presetToRange, serializeRange, type DateRange, type RangeCompareMode, type RangePreset,
} from "@/lib/date-range";
import { cn } from "@/lib/utils";

interface Delta {
  reconciledRevenuePct: number | null;
  reconciledCountPct: number | null;
  inFlightAmountPct: number | null;
  activeStudentCountPct: number | null;
  monthPeriodsConsumedPct: number | null;
  renewOrderRatePct: number | null;
}

interface Row {
  campusId: string; campusName: string;
  reconciledRevenue: number; reconciledCount: number;
  inFlightAmount: number; activeStudentCount: number;
  monthPeriodsConsumed: number; renewOrderRate: number;
  delta?: Delta;
}

const yuan = (cents: number) => `¥${(cents / 100).toLocaleString("zh-CN", { maximumFractionDigits: 0 })}`;

const COMPARE_LABEL: Record<RangeCompareMode, string> = {
  none: "",
  yoy: "去年同期",
  mom: "上月同期",
  wow: "上周同期",
};

function DeltaBadge({ pct }: { pct: number | null | undefined }) {
  if (pct === null || pct === undefined) return <span className="text-xs text-muted-foreground">—</span>;
  const Icon = pct > 0 ? ArrowUp : pct < 0 ? ArrowDown : Minus;
  const color = pct > 0 ? "text-emerald-600" : pct < 0 ? "text-red-600" : "text-muted-foreground";
  return (
    <span className={cn("inline-flex items-center gap-0.5 text-xs", color)}>
      <Icon className="size-3" />
      {Math.abs(pct).toFixed(1)}%
    </span>
  );
}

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
    const p = new URLSearchParams({ from, to });
    if (picker.compare !== "none") p.set("compare", picker.compare);
    return p.toString();
  }, [picker.range, picker.compare]);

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

  const showCompare = picker.compare !== "none";
  const compareLabel = COMPARE_LABEL[picker.compare];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold">校区对比矩阵</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            所有营业校区 × 6 个核心 KPI 横向对比{showCompare ? `；对比方式：${compareLabel}` : ""}
          </p>
        </div>
        <DateRangePicker value={picker} onChange={setPicker} />
      </div>

      <ReportDataTable<Row>
        rows={rows}
        columns={[
          { key: "campusName", label: "校区" },
          {
            key: "reconciledRevenue", label: "已对账营收", className: "text-right tabular-nums",
            render: (r) => (
              <div className="flex flex-col items-end gap-0.5">
                <span>{yuan(r.reconciledRevenue)}</span>
                {showCompare && <DeltaBadge pct={r.delta?.reconciledRevenuePct} />}
              </div>
            ),
          },
          {
            key: "reconciledCount", label: "成单数", className: "text-right tabular-nums",
            render: (r) => (
              <div className="flex flex-col items-end gap-0.5">
                <span>{r.reconciledCount}</span>
                {showCompare && <DeltaBadge pct={r.delta?.reconciledCountPct} />}
              </div>
            ),
          },
          {
            key: "inFlightAmount", label: "在途资金", className: "text-right tabular-nums",
            render: (r) => (
              <div className="flex flex-col items-end gap-0.5">
                <span>{yuan(r.inFlightAmount)}</span>
                {showCompare && <DeltaBadge pct={r.delta?.inFlightAmountPct} />}
              </div>
            ),
          },
          {
            key: "activeStudentCount", label: "在读学生", className: "text-right tabular-nums",
            render: (r) => (
              <div className="flex flex-col items-end gap-0.5">
                <span>{r.activeStudentCount}</span>
                {showCompare && <DeltaBadge pct={r.delta?.activeStudentCountPct} />}
              </div>
            ),
          },
          {
            key: "monthPeriodsConsumed", label: "课消", className: "text-right tabular-nums",
            render: (r) => (
              <div className="flex flex-col items-end gap-0.5">
                <span>{r.monthPeriodsConsumed}</span>
                {showCompare && <DeltaBadge pct={r.delta?.monthPeriodsConsumedPct} />}
              </div>
            ),
          },
          {
            key: "renewOrderRate", label: "续费率(%)", className: "text-right tabular-nums",
            render: (r) => (
              <div className="flex flex-col items-end gap-0.5">
                <span>{r.renewOrderRate.toFixed(1)}</span>
                {showCompare && <DeltaBadge pct={r.delta?.renewOrderRatePct} />}
              </div>
            ),
          },
        ]}
        loading={loading}
        emptyText="暂无校区数据"
      />
    </div>
  );
}
