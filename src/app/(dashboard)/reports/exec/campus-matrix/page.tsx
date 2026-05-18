"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { ReportDataTable, DateRangePicker, DeltaBadge } from "@/components/reports";
import { defaultPickerValue, serializeRange, COMPARE_MODE_LABEL } from "@/lib/date-range";
import { formatYuan } from "@/lib/format-money";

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

const yuan0 = (c: number) => formatYuan(c, { digits: 0 });

export default function CampusMatrixPage() {
  const [picker, setPicker] = useState(() => defaultPickerValue("thisMonth"));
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
  const compareLabel = COMPARE_MODE_LABEL[picker.compare];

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
                <span>{yuan0(r.reconciledRevenue)}</span>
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
                <span>{yuan0(r.inFlightAmount)}</span>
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
