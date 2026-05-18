"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import {
  ReportDataTable, ExportMenu, DateRangePicker,
} from "@/components/reports";
import { useCampusStore } from "@/hooks/use-campus";
import { downloadFromUrl } from "@/lib/export-download";
import {
  presetToRange, serializeRange, type DateRange, type RangeCompareMode, type RangePreset,
} from "@/lib/date-range";

interface LeaderboardRow {
  sellerId: string; sellerName: string;
  newCount: number; newAmount: number;
  renewCount: number; renewAmount: number;
  totalCount: number; totalAmount: number;
  arpu: number;
}

const yuan = (cents: number) => `¥${(cents / 100).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;

export default function LeaderboardPage() {
  const { campusId } = useCampusStore();
  const [picker, setPicker] = useState<{ preset: RangePreset; range: DateRange | null; compare: RangeCompareMode }>(() => ({
    preset: "thisMonth",
    range: presetToRange("thisMonth"),
    compare: "none",
  }));
  const [data, setData] = useState<LeaderboardRow[]>([]);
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
      const r = await fetch(`/api/reports/sales/leaderboard?${query}`);
      const json = await r.json();
      if (json.success) setData(json.data);
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => { load(); }, [load]);

  const handleExport = useCallback(async () => {
    if (!query) return;
    await downloadFromUrl(`/api/reports/sales/leaderboard/export?${query}`, "sales-leaderboard.xlsx");
  }, [query]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold">销售业绩榜</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            按时间范围聚合，招新 vs 续费拆分 + ARPU 客单价（参考中金 K12 模型）
          </p>
        </div>
        <div className="flex items-center gap-2">
          <DateRangePicker value={picker} onChange={setPicker} />
          <ExportMenu onExport={handleExport} formats={["xlsx"]} />
        </div>
      </div>

      <ReportDataTable<LeaderboardRow>
        rows={data}
        columns={[
          { key: "sellerName", label: "销售" },
          { key: "newCount", label: "招新单数", className: "text-right tabular-nums" },
          { key: "newAmount", label: "招新金额", className: "text-right tabular-nums", render: (r) => yuan(r.newAmount) },
          { key: "renewCount", label: "续费单数", className: "text-right tabular-nums" },
          { key: "renewAmount", label: "续费金额", className: "text-right tabular-nums", render: (r) => yuan(r.renewAmount) },
          { key: "totalAmount", label: "总金额", className: "text-right tabular-nums", render: (r) => yuan(r.totalAmount) },
          { key: "arpu", label: "客单价", className: "text-right tabular-nums", render: (r) => yuan(r.arpu) },
        ]}
        loading={loading}
        emptyText="该时段无销售业绩"
      />
    </div>
  );
}
