"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { Wallet } from "lucide-react";
import {
  StatCard, ReportDataTable, ExportMenu, DateRangePicker, TrendChart,
} from "@/components/reports";
import { useCampusStore } from "@/hooks/use-campus";
import { downloadFromUrl } from "@/lib/export-download";
import {
  presetToRange, serializeRange, type DateRange, type RangeCompareMode, type RangePreset,
} from "@/lib/date-range";

interface MethodRow { payMethod: string; subChannel: string | null; count: number; amount: number; }
interface DayRow { date: string; offline: number; wechat: number; alipay: number; total: number; }
interface Resp { byMethod: MethodRow[]; byDay: DayRow[]; total: { count: number; amount: number }; }

const yuan = (cents: number) => `¥${(cents / 100).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;
const PM_LABEL: Record<string, string> = { offline: "线下转账", wechat: "微信支付", alipay: "支付宝", unknown: "未知" };

export default function MonthlyPage() {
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
      const r = await fetch(`/api/reports/finance/monthly?${query}`);
      const json = await r.json();
      if (json.success) setData(json.data);
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => { load(); }, [load]);

  const handleExport = useCallback(async () => {
    if (!query) return;
    await downloadFromUrl(`/api/reports/finance/monthly/export?${query}`, "monthly.xlsx");
  }, [query]);

  const total = data?.total;
  const trendData = (data?.byDay ?? []).map((d) => ({ date: d.date.slice(5), value: d.total / 100 }));

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold">月度对账</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Payment.status=10 已到账明细，按 payMethod × subChannel 聚合 + 每日趋势
          </p>
        </div>
        <div className="flex items-center gap-2">
          <DateRangePicker value={picker} onChange={setPicker} />
          <ExportMenu onExport={handleExport} formats={["xlsx"]} />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <StatCard label="到账总额" value={total ? yuan(total.amount) : "—"} hint={total ? `${total.count} 笔` : ""} icon={Wallet} loading={loading} />
        <StatCard label="平均单笔" value={total && total.count > 0 ? yuan(Math.round(total.amount / total.count)) : "—"} loading={loading} />
      </div>

      <TrendChart title="每日到账总额（元）" data={trendData} height={220} loading={loading} />

      <div>
        <h2 className="text-base font-medium mb-3">按支付方式拆分</h2>
        <ReportDataTable<MethodRow>
          rows={data?.byMethod ?? []}
          columns={[
            { key: "payMethod", label: "支付方式", render: (r) => PM_LABEL[r.payMethod] ?? r.payMethod },
            { key: "subChannel", label: "子渠道", render: (r) => r.subChannel ?? "-" },
            { key: "count", label: "笔数", className: "text-right tabular-nums" },
            { key: "amount", label: "金额", className: "text-right tabular-nums", render: (r) => yuan(r.amount) },
          ]}
          loading={loading}
          emptyText="该时段无到账记录"
        />
      </div>
    </div>
  );
}
