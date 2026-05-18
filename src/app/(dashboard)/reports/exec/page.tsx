"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { Briefcase, CircleDollarSign, Clock, GraduationCap, Repeat, TrendingUp } from "lucide-react";
import { StatCard, TrendChart, DateRangePicker } from "@/components/reports";
import { useCampusStore } from "@/hooks/use-campus";
import {
  presetToRange, serializeRange, type DateRange, type RangeCompareMode, type RangePreset,
} from "@/lib/date-range";

interface Dashboard {
  reconciledRevenue: number;
  reconciledCount: number;
  inFlightAmount: number;
  inFlightCount: number;
  activeStudentCount: number;
  monthPeriodsConsumed: number;
  renewOrderRate: number;
  trend: Array<{ date: string; revenue: number }>;
}

const yuan = (cents: number) => `¥${(cents / 100).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;

export default function ExecDashboardPage() {
  const { campusId } = useCampusStore();
  const [picker, setPicker] = useState<{ preset: RangePreset; range: DateRange | null; compare: RangeCompareMode }>(() => ({
    preset: "thisMonth",
    range: presetToRange("thisMonth"),
    compare: "none",
  }));
  const [data, setData] = useState<Dashboard | null>(null);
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
      const r = await fetch(`/api/reports/exec/dashboard?${query}`);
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
          <h1 className="text-2xl font-semibold">公司大盘</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            CEO/董事会视角：营收 + 学生 + 课消 + 续费率 跨域汇总
          </p>
        </div>
        <DateRangePicker value={picker} onChange={setPicker} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
        <StatCard label="已对账营收" value={data ? yuan(data.reconciledRevenue) : "—"} hint={data ? `${data.reconciledCount} 单` : ""} icon={CircleDollarSign} loading={loading} />
        <StatCard label="在途资金" value={data ? yuan(data.inFlightAmount) : "—"} hint={data ? `${data.inFlightCount} 单` : ""} icon={Clock} loading={loading} />
        <StatCard label="在读学生" value={data ? data.activeStudentCount : "—"} unit="人" icon={GraduationCap} loading={loading} />
        <StatCard label="本期课消" value={data ? data.monthPeriodsConsumed : "—"} unit="课时" icon={Briefcase} loading={loading} />
        <StatCard label="续费率" value={data ? `${data.renewOrderRate.toFixed(1)}%` : "—"} hint="订单维度" icon={Repeat} loading={loading} />
        <StatCard label="新增订单" value={data ? data.reconciledCount + data.inFlightCount : "—"} hint="已对账+在途" icon={TrendingUp} loading={loading} />
      </div>

      <TrendChart
        title="每日营收（元）"
        data={(data?.trend ?? []).map((p) => ({ date: p.date.slice(5), value: p.revenue / 100 }))}
        height={260}
        loading={loading}
      />
    </div>
  );
}
