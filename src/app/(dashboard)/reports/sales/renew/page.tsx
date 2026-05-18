"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { Repeat, Users } from "lucide-react";
import { StatCard, DateRangePicker } from "@/components/reports";
import { useCampusStore } from "@/hooks/use-campus";
import {
  presetToRange, serializeRange, type DateRange, type RangeCompareMode, type RangePreset,
} from "@/lib/date-range";

interface Resp {
  newOrderCount: number;
  newOrderAmount: number;
  renewOrderCount: number;
  renewOrderAmount: number;
  renewOrderRate: number;
  newStudentCount: number;
  renewStudentCount: number;
  renewStudentRate: number;
}

const yuan = (cents: number) => `¥${(cents / 100).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;

export default function RenewRatePage() {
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
      const r = await fetch(`/api/reports/sales/renew?${query}`);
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
          <h1 className="text-2xl font-semibold">续费率分析</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Order.businessType 招新 vs 续费拆分；OR 语义（rolling≥40 OR seasonal≥30）由订单创建时已判定（lessons #161）
          </p>
        </div>
        <DateRangePicker value={picker} onChange={setPicker} />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="续费订单率"
          value={data ? `${data.renewOrderRate.toFixed(1)}%` : "—"}
          hint={data ? `${data.renewOrderCount} 续费 / ${data.newOrderCount} 招新` : ""}
          icon={Repeat}
          loading={loading}
        />
        <StatCard
          label="续费学生率"
          value={data ? `${data.renewStudentRate.toFixed(1)}%` : "—"}
          hint={data ? `${data.renewStudentCount} 续费学生 / ${data.newStudentCount + data.renewStudentCount} 付费学生` : ""}
          icon={Users}
          loading={loading}
        />
        <StatCard label="招新业绩" value={data ? yuan(data.newOrderAmount) : "—"} hint={data ? `${data.newOrderCount} 单` : ""} loading={loading} />
        <StatCard label="续费业绩" value={data ? yuan(data.renewOrderAmount) : "—"} hint={data ? `${data.renewOrderCount} 单` : ""} loading={loading} />
      </div>
    </div>
  );
}
