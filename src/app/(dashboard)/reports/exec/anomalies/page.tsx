"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { AlertCircle, Ban, ShieldAlert } from "lucide-react";
import { StatCard, DateRangePicker } from "@/components/reports";
import { useCampusStore } from "@/hooks/use-campus";
import {
  presetToRange, serializeRange, type DateRange, type RangeCompareMode, type RangePreset,
} from "@/lib/date-range";

interface Resp {
  anomalyPaymentCount: number; anomalyPaymentAmount: number;
  mismatchRefundCount: number; mismatchRefundAmount: number;
  lostOrderCount: number; lostOrderAmount: number;
}

const yuan = (cents: number) => `¥${(cents / 100).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;

export default function AnomaliesPage() {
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
      const r = await fetch(`/api/reports/exec/anomalies?${query}`);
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
          <h1 className="text-2xl font-semibold">对账异常台账</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            三出口分流（lessons #134 #136）：误标异常 / 金额不符退款 / 丢账关单
          </p>
        </div>
        <DateRangePicker value={picker} onChange={setPicker} />
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard
          label="对账异常（reviewStatus=3）"
          value={data ? data.anomalyPaymentCount : "—"}
          hint={data ? `涉及 ${yuan(data.anomalyPaymentAmount)}` : ""}
          icon={AlertCircle}
          loading={loading}
        />
        <StatCard
          label="金额不符退款"
          value={data ? data.mismatchRefundCount : "—"}
          hint={data ? `退款 ${yuan(data.mismatchRefundAmount)}` : ""}
          icon={ShieldAlert}
          loading={loading}
        />
        <StatCard
          label="丢账关单"
          value={data ? data.lostOrderCount : "—"}
          hint={data ? `涉及 ${yuan(data.lostOrderAmount)}` : ""}
          icon={Ban}
          loading={loading}
        />
      </div>
    </div>
  );
}
