"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { Undo2 } from "lucide-react";
import {
  StatCard, ReportDataTable, ExportMenu, DateRangePicker, FunnelChart,
} from "@/components/reports";
import { useCampusStore } from "@/hooks/use-campus";
import { downloadFromUrl } from "@/lib/export-download";
import {
  presetToRange, serializeRange, type DateRange, type RangeCompareMode, type RangePreset,
} from "@/lib/date-range";

interface ByTypeRow {
  refundType: number; label: string;
  appliedCount: number; appliedAmount: number;
  approvedCount: number; approvedAmount: number;
  executedCount: number; executedAmount: number;
}
interface Resp {
  byType: ByTypeRow[];
  funnel: { applied: number; approved: number; executed: number };
  total: { count: number; amount: number };
}

const yuan = (cents: number) => `¥${(cents / 100).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;

export default function RefundReportPage() {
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
    const params = new URLSearchParams({ from, to });
    if (campusId) params.set("campusId", campusId);
    return params.toString();
  }, [picker.range, campusId]);

  const load = useCallback(async () => {
    if (!query) return;
    setLoading(true);
    try {
      const r = await fetch(`/api/reports/finance/refund?${query}`);
      const json = await r.json();
      if (json.success) setData(json.data);
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => { load(); }, [load]);

  const handleExport = useCallback(async () => {
    if (!query) return;
    await downloadFromUrl(`/api/reports/finance/refund/export?${query}`, "refund.xlsx");
  }, [query]);

  const total = data?.total;
  const funnelData = data
    ? [
        { label: "申请", value: data.funnel.applied },
        { label: "通过", value: data.funnel.approved },
        { label: "执行", value: data.funnel.executed },
      ]
    : [];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold">退款分析</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Refund 按 refundType 7 类聚类 + 申请→通过→执行三阶段漏斗（lessons #134 #136）
          </p>
        </div>
        <div className="flex items-center gap-2">
          <DateRangePicker value={picker} onChange={setPicker} />
          <ExportMenu onExport={handleExport} formats={["xlsx"]} />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <StatCard label="退款总额（申请）" value={total ? yuan(total.amount) : "—"} hint={total ? `${total.count} 单` : ""} icon={Undo2} loading={loading} />
        <StatCard label="执行率" value={data && data.funnel.applied > 0 ? `${((data.funnel.executed / data.funnel.applied) * 100).toFixed(1)}%` : "—"} hint="执行 / 申请" loading={loading} />
      </div>

      <FunnelChart title="退款审批漏斗" data={funnelData} showRate loading={loading} />

      <div>
        <h2 className="text-base font-medium mb-3">按退款类型拆分</h2>
        <ReportDataTable<ByTypeRow>
          rows={data?.byType ?? []}
          columns={[
            { key: "label", label: "类型" },
            { key: "appliedCount", label: "申请", className: "text-right tabular-nums" },
            { key: "appliedAmount", label: "申请金额", className: "text-right tabular-nums", render: (r) => yuan(r.appliedAmount) },
            { key: "approvedCount", label: "通过", className: "text-right tabular-nums" },
            { key: "executedCount", label: "执行", className: "text-right tabular-nums" },
            { key: "executedAmount", label: "执行金额", className: "text-right tabular-nums", render: (r) => yuan(r.executedAmount) },
          ]}
          loading={loading}
          emptyText="该时段无退款记录"
        />
      </div>
    </div>
  );
}
