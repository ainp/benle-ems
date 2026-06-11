"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { CircleDollarSign, Clock, Coins, Layers, Package } from "lucide-react";
import {
  StatCard,
  CompareTable,
  DateRangePicker,
  ExportMenu,
  TrendChart,
} from "@/components/reports";
import { useCampusStore } from "@/hooks/use-campus";
import { downloadFromUrl } from "@/lib/export-download";
import {
  presetToRange,
  serializeRange,
  type DateRange,
  type RangeCompareMode,
  type RangePreset,
} from "@/lib/date-range";

interface KpiResp {
  reconciledRevenue: number;
  reconciledCount: number;
  inFlightAmount: number;
  inFlightCount: number;
  deferredRevenue: number;
  earnedRevenue: number;
  goodsRevenue: number;
}

interface ByCampusRow {
  campusId: string;
  campusName: string;
  reconciledRevenue: number;
  reconciledCount: number;
  inFlightAmount: number;
  inFlightCount: number;
}

interface TrendPoint {
  date: string;
  reconciledRevenue: number;
  inFlightAmount: number;
}

interface CashReceiptRow {
  campusId: string;
  campusName: string;
  bookingRevenue: number;
  cashReceipt: number;
  net: number;
}

interface CashReceiptDualView {
  totalBooking: number;
  totalCash: number;
  rows: CashReceiptRow[];
}

interface SettlementPairRow {
  periodMonth: string;
  payeeCampusId: string;
  payeeCampusName: string;
  oweToCampusId: string;
  oweToCampusName: string;
  grossCharge: number;
  grossReversal: number;
  netOwed: number;
}

interface InterEntitySettlementView {
  rows: SettlementPairRow[];
  totalNetOwed: number;
}

interface RevenueResp {
  kpi: KpiResp;
  byCampus: ByCampusRow[];
  trend: TrendPoint[];
  cashReceipt: CashReceiptDualView;
  settlement: InterEntitySettlementView;
}

import { formatYuan } from "@/lib/format-money";

const yuan = (cents: number) => formatYuan(cents);

export default function FinanceReportsPage() {
  const { campusId } = useCampusStore();

  // 默认：今日（财务最高频视图）
  const [picker, setPicker] = useState<{ preset: RangePreset; range: DateRange | null; compare: RangeCompareMode }>(() => ({
    preset: "today",
    range: presetToRange("today"),
    compare: "none",
  }));
  const [data, setData] = useState<RevenueResp | null>(null);
  const [loading, setLoading] = useState(true);

  const queryString = useMemo(() => {
    if (!picker.range) return null;
    const { from, to } = serializeRange(picker.range);
    const params = new URLSearchParams({ from, to });
    if (campusId) params.set("campusId", campusId);
    return params.toString();
  }, [picker.range, campusId]);

  const load = useCallback(async () => {
    if (!queryString) return;
    setLoading(true);
    try {
      const r = await fetch(`/api/reports/finance/revenue?${queryString}`);
      const json = await r.json();
      if (json.success) setData(json.data);
    } finally {
      setLoading(false);
    }
  }, [queryString]);

  useEffect(() => {
    load();
  }, [load]);

  const handleExport = useCallback(async () => {
    if (!queryString) return;
    await downloadFromUrl(`/api/reports/finance/revenue/export?${queryString}`, "revenue-daily.xlsx");
  }, [queryString]);

  const kpi = data?.kpi;
  const byCampus = data?.byCampus ?? [];
  const cashReceipt = data?.cashReceipt;
  const hasCrossPayee = (cashReceipt?.rows ?? []).some((r) => r.net !== 0);
  const settlement = data?.settlement;
  const settlementRows = settlement?.rows ?? [];

  return (
    <div className="space-y-6">
      {/* 头部 */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold">营收日报</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            按时间范围聚合 5 张 KPI + 跨校区横向对比；已对账与在途资金双视角（lessons #127）
          </p>
        </div>
        <div className="flex items-center gap-2">
          <DateRangePicker value={picker} onChange={setPicker} />
          <ExportMenu onExport={handleExport} formats={["xlsx"]} />
        </div>
      </div>

      {/* 5 张 KPI 卡片 */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard
          label="已对账营收"
          value={kpi ? yuan(kpi.reconciledRevenue) : "—"}
          hint={kpi ? `${kpi.reconciledCount} 单` : ""}
          icon={CircleDollarSign}
          loading={loading}
        />
        <StatCard
          label="在途资金"
          value={kpi ? yuan(kpi.inFlightAmount) : "—"}
          hint={kpi ? `${kpi.inFlightCount} 单待对账` : ""}
          icon={Clock}
          loading={loading}
        />
        <StatCard
          label="预收余额"
          value={kpi ? yuan(kpi.deferredRevenue) : "—"}
          hint="未消耗课时学费"
          icon={Layers}
          loading={loading}
        />
        <StatCard
          label="真实收入"
          value={kpi ? yuan(kpi.earnedRevenue) : "—"}
          hint="已通过考勤消耗"
          icon={Coins}
          loading={loading}
        />
        <StatCard
          label="教材收入"
          value={kpi ? yuan(kpi.goodsRevenue) : "—"}
          hint="非课程项收款"
          icon={Package}
          loading={loading}
        />
      </div>

      {/* 每日趋势线（P2.3）— 已对账 vs 在途 */}
      <TrendChart
        title="每日营收趋势（元）"
        data={(data?.trend ?? []).map((p) => ({
          date: p.date.slice(5),
          value: p.reconciledRevenue / 100,
          compareValue: p.inFlightAmount / 100,
        }))}
        compareLabel="在途资金"
        height={240}
        loading={loading}
      />

      {/* 校区横向对比 */}
      <div>
        <h2 className="text-base font-medium mb-3">校区横向对比</h2>
        <CompareTable
          rows={byCampus.map((c) => ({
            name: c.campusName,
            metrics: {
              reconciledRevenue: c.reconciledRevenue,
              reconciledCount: c.reconciledCount,
              inFlightAmount: c.inFlightAmount,
              inFlightCount: c.inFlightCount,
            },
          }))}
          columns={[
            { key: "reconciledRevenue", label: "已对账营收", fmt: (v) => yuan(v) },
            { key: "reconciledCount", label: "已对账单数" },
            { key: "inFlightAmount", label: "在途资金", fmt: (v) => yuan(v) },
            { key: "inFlightCount", label: "在途单数" },
          ]}
          loading={loading}
        />
      </div>

      {/* P2-C 实收现金流双口径：记账营收（按报名校区）vs 实收现金（按收款账户实际到账法人） */}
      <div>
        <h2 className="text-base font-medium mb-1">实收现金流（记账营收 vs 实际到账法人）</h2>
        <p className="mb-3 text-sm text-muted-foreground">
          记账营收按报名校区（业绩/分润口径，恒不变）；实收现金按收款账户实际到账法人。
          净往来 &gt;0 = 代他人收款（应付出去），&lt;0 = 被他人代收（应收回来）。两口径总额恒等
          {cashReceipt ? `（合计 ${yuan(cashReceipt.totalBooking)}）` : ""}。
          {!hasCrossPayee && "（当前全部本校自收，无跨法人往来）"}
        </p>
        <CompareTable
          rows={(cashReceipt?.rows ?? []).map((c) => ({
            name: c.campusName,
            metrics: {
              bookingRevenue: c.bookingRevenue,
              cashReceipt: c.cashReceipt,
              net: c.net,
            },
          }))}
          columns={[
            { key: "bookingRevenue", label: "记账营收", fmt: (v) => yuan(v) },
            { key: "cashReceipt", label: "实收现金", fmt: (v) => yuan(v) },
            { key: "net", label: "净往来", fmt: (v) => (v > 0 ? `+${yuan(v)}` : yuan(v)) },
          ]}
          loading={loading}
        />
      </div>

      {/* P2-B 跨实体清分台账：同集团内「B 代 A 收」按月归集的净往来款（B 欠 A），月结对平 */}
      <div>
        <h2 className="text-base font-medium mb-1">跨实体清分台账（同集团代收往来款）</h2>
        <p className="mb-3 text-sm text-muted-foreground">
          同一集团内一家法人代另一家收款时记往来款：代收方欠记账方。净欠 = 代收累计 − 退款冲销累计，按月与对方法人线下结清。
          {settlement ? `（本期净往来合计 ${yuan(settlement.totalNetOwed)}）` : ""}
          {settlementRows.length === 0 && "（当前无跨法人代收，台账为空）"}
        </p>
        {settlementRows.length > 0 && (
          <CompareTable
            rows={settlementRows.map((s) => ({
              name: `${s.periodMonth}　${s.payeeCampusName} 代收 → 欠 ${s.oweToCampusName}`,
              metrics: {
                grossCharge: s.grossCharge,
                grossReversal: s.grossReversal,
                netOwed: s.netOwed,
              },
            }))}
            columns={[
              { key: "grossCharge", label: "代收累计", fmt: (v) => yuan(v) },
              { key: "grossReversal", label: "退款冲销", fmt: (v) => yuan(v) },
              { key: "netOwed", label: "净欠款", fmt: (v) => yuan(v) },
            ]}
            loading={loading}
          />
        )}
      </div>
    </div>
  );
}
