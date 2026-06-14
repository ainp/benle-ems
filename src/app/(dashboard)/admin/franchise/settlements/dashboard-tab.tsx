"use client";
import { TrendingUp } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";

/**
 * 加盟商运营看板 Tab — HQ 视角（M3-A 第五批 — 2026-05-21）
 *
 * 5 KPI + 6 widget：12 月营收堆叠面积图 + 分润占比 donut + Top10 横向条形 + 状态分布 pie + 30 天异常告警 list
 *
 * 入口：/admin/franchise/settlements 顶部 Tab「运营看板」（仅 HQ 可见）
 *
 * URL 同步：?from=YYYY-MM&to=YYYY-MM；默认近 12 月
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis, Legend,
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { PieDistribution } from "@/components/home/widgets/pie-distribution";
import { BarComparison } from "@/components/home/widgets/bar-comparison";

interface DashboardKpi {
  key: string;
  label: string;
  value: number | string;
  unit?: string;
  tone?: "default" | "warning" | "danger" | "success";
  hint?: string;
}

interface RevenueTrendPoint {
  month: string;
  grossCents: number;
  netCents: number;
  tuitionCents: number;
  settlementCount: number;
}

interface RoyaltyBreakdownSlice {
  key: string;
  label: string;
  valueCents: number;
}

interface OrgRankRow {
  organizationId: string;
  orgCode: string;
  orgName: string;
  shortName: string | null;
  totalPayableCents: number;
  grossRevenueCents: number;
  settlementCount: number;
}

interface StatusSlice {
  status: number;
  label: string;
  count: number;
}

interface AnomalyTimelineRow {
  notificationId: string;
  createdAt: string;
  organizationId: string | null;
  orgCode: string | null;
  orgName: string | null;
  periodMonth: string | null;
  settlementId: string | null;
  dimensions: { dimension: string; deltaRate: number; triggered: boolean }[];
}

interface DashboardData {
  range: { from: string; to: string; months: string[] };
  kpis: DashboardKpi[];
  revenueTrend: RevenueTrendPoint[];
  royaltyBreakdown: RoyaltyBreakdownSlice[];
  top10Orgs: OrgRankRow[];
  statusDistribution: StatusSlice[];
  anomalyTimeline: AnomalyTimelineRow[];
  generatedAt: string;
}

const STATUS_COLORS: Record<number, string> = {
  1: "hsl(38 92% 50%)",          // 待确认 黄
  2: "hsl(var(--chart-1))",      // 已确认 品牌青绿（原硬编码蓝，去体系外色）
  3: "hsl(142 71% 45%)",         // 已付款 绿
  4: "hsl(0 84% 60%)",           // 争议中 红
  5: "hsl(220 14% 71%)",         // 已核销 灰
};

const ROYALTY_COLORS: Record<string, string> = {
  royalty: "hsl(var(--chart-1))",     // 品牌青绿（原硬编码蓝）
  management_fee: "hsl(262 83% 58%)",
  org_net: "hsl(142 71% 45%)",
};

const TONE_BADGE: Record<NonNullable<DashboardKpi["tone"]>, string> = {
  default: "bg-muted text-foreground",
  success: "bg-success text-success-foreground",
  warning: "bg-warning text-warning-foreground",
  danger: "bg-destructive/10 text-destructive",
};

const DIMENSION_LABEL: Record<string, string> = {
  mom: "环比",
  yoy: "同比",
};

function fmtYuan(cents: number): string {
  return `¥${(cents / 100).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtPct(rate: number): string {
  const sign = rate > 0 ? "+" : "";
  return `${sign}${(rate * 100).toFixed(1)}%`;
}

export function DashboardTab() {
  const router = useRouter();
  const sp = useSearchParams();

  const initialFrom = sp.get("from") ?? "";
  const initialTo = sp.get("to") ?? "";

  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState(initialTo);
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const q = new URLSearchParams();
      if (from) q.set("from", from);
      if (to) q.set("to", to);
      const r = await fetch(`/api/admin/franchise/dashboard${q.toString() ? `?${q.toString()}` : ""}`);
      const j = await r.json();
      if (j.success) {
        setData(j.data);
      } else {
        setError(j.error?.message ?? "加载失败");
        toast.error(j.error?.message ?? "加载失败");
      }
    } catch {
      setError("网络异常");
      toast.error("网络异常");
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => { load(); }, [load]);

  const handleApply = () => {
    const params = new URLSearchParams(sp.toString());
    if (from) params.set("from", from); else params.delete("from");
    if (to) params.set("to", to); else params.delete("to");
    router.replace(`?${params.toString()}`, { scroll: false });
    load();
  };

  const handleReset = () => {
    setFrom("");
    setTo("");
    const params = new URLSearchParams(sp.toString());
    params.delete("from");
    params.delete("to");
    router.replace(`?${params.toString()}`, { scroll: false });
  };

  const trendData = useMemo(
    () =>
      (data?.revenueTrend ?? []).map((p) => ({
        month: p.month,
        毛收入: p.grossCents / 100,
        净收入: p.netCents / 100,
        学费: p.tuitionCents / 100,
      })),
    [data],
  );

  const pieData = useMemo(
    () =>
      (data?.royaltyBreakdown ?? []).map((s) => ({
        name: s.label,
        value: s.valueCents,
        color: ROYALTY_COLORS[s.key],
      })),
    [data],
  );

  const statusPieData = useMemo(
    () =>
      (data?.statusDistribution ?? []).map((s) => ({
        name: s.label,
        value: s.count,
        color: STATUS_COLORS[s.status],
      })),
    [data],
  );

  const top10BarData = useMemo(
    () =>
      (data?.top10Orgs ?? []).map((r) => ({
        name: r.shortName ?? r.orgName,
        value: r.totalPayableCents,
        secondary: { label: "毛收入", value: r.grossRevenueCents },
      })),
    [data],
  );

  return (
    <div className="flex flex-col gap-4">
      {/* 时间窗 picker */}
      <Card>
        <CardContent className="flex flex-wrap items-center gap-2 py-4">
          <span className="text-sm text-muted-foreground">时间窗</span>
          <Input
            type="month"
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="w-40"
            aria-label="起始月"
          />
          <span className="text-muted-foreground">→</span>
          <Input
            type="month"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            className="w-40"
            aria-label="结束月"
          />
          <Button size="sm" onClick={handleApply} disabled={loading}>应用</Button>
          <Button size="sm" variant="outline" onClick={handleReset} disabled={loading}>近 12 月</Button>
          {data && (
            <span className="ml-auto text-xs text-muted-foreground">
              {data.range.from} ~ {data.range.to}，更新于 {new Date(data.generatedAt).toLocaleTimeString("zh-CN")}
            </span>
          )}
        </CardContent>
      </Card>

      {error && (
        <Card>
          <CardContent className="py-8 text-center text-sm text-red-600">{error}</CardContent>
        </Card>
      )}

      {/* 5 KPI 卡 */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {(data?.kpis ?? (Array.from({ length: 5 }).map((_, i) => ({ key: `ph${i}`, label: "加载中", value: "—" })) as DashboardKpi[])).map((k) => (
          <Card key={k.key} className={cn(loading && "animate-pulse")}>
            <CardHeader className="pb-1">
              <CardTitle className="text-xs font-medium text-muted-foreground">{k.label}</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex items-baseline gap-1">
                <span className={cn("text-2xl font-semibold tabular px-1.5 rounded", k.tone ? TONE_BADGE[k.tone] : undefined)}>
                  {k.value}
                </span>
                {k.unit && <span className="text-xs text-muted-foreground">{k.unit}</span>}
              </div>
              {k.hint && <p className="mt-1 text-xs text-muted-foreground">{k.hint}</p>}
            </CardContent>
          </Card>
        ))}
      </div>

      {/* 营收趋势堆叠面积图 */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium text-muted-foreground">营收趋势（仅 status≥2 入图）</CardTitle>
        </CardHeader>
        <CardContent>
          {trendData.length === 0 ? (
            <EmptyState size="sm" icon={TrendingUp} title="暂无数据" />
          ) : (
            <ResponsiveContainer width="100%" height={280}>
              <AreaChart data={trendData} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="gross-grad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="hsl(var(--chart-1))" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="hsl(var(--chart-1))" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="net-grad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="hsl(142 71% 45%)" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="hsl(142 71% 45%)" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="tuition-grad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="hsl(262 83% 58%)" stopOpacity={0.4} />
                    <stop offset="95%" stopColor="hsl(262 83% 58%)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
                <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" tickFormatter={(v) => `¥${v.toLocaleString("zh-CN")}`} />
                <Tooltip
                  contentStyle={{ fontSize: 12, borderRadius: 6, border: "1px solid hsl(var(--border))" }}
                  formatter={(v) => `¥${Number(v).toLocaleString("zh-CN")}`}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Area type="monotone" dataKey="毛收入" stroke="hsl(var(--chart-1))" fill="url(#gross-grad)" strokeWidth={2} />
                <Area type="monotone" dataKey="净收入" stroke="hsl(142 71% 45%)" fill="url(#net-grad)" strokeWidth={2} />
                <Area type="monotone" dataKey="学费" stroke="hsl(262 83% 58%)" fill="url(#tuition-grad)" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* 分润占比 donut */}
        <PieDistribution
          title="分润占比（窗口累计）"
          data={pieData}
          formatValue={fmtYuan}
          loading={loading}
        />
        {/* 状态分布 pie */}
        <PieDistribution
          title="月结状态分布"
          data={statusPieData}
          formatValue={(v) => `${v} 份`}
          loading={loading}
        />
      </div>

      {/* Top10 加盟商排行 */}
      <BarComparison
        title="Top10 加盟商（按总应付）"
        data={top10BarData}
        formatValue={fmtYuan}
        loading={loading}
        height={320}
      />

      {/* 近 30 天异常告警 timeline */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium text-muted-foreground">近 30 天异常告警</CardTitle>
        </CardHeader>
        <CardContent>
          {(!data || data.anomalyTimeline.length === 0) ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {loading ? "加载中..." : "无异常告警"}
            </p>
          ) : (
            <ul className="divide-y divide-border">
              {data.anomalyTimeline.map((a) => (
                <li key={a.notificationId} className="py-3 flex flex-col gap-1 sm:flex-row sm:items-start sm:gap-3">
                  <span className="text-xs text-muted-foreground tabular shrink-0 sm:w-32">
                    {new Date(a.createdAt).toLocaleString("zh-CN", { hour12: false })}
                  </span>
                  <span className="text-sm font-medium">
                    {a.orgName ?? "未知加盟商"}
                    {a.orgCode && <span className="ml-1 text-xs text-muted-foreground">({a.orgCode})</span>}
                  </span>
                  {a.periodMonth && (
                    <Badge variant="outline" className="shrink-0">{a.periodMonth}</Badge>
                  )}
                  <div className="flex flex-wrap items-center gap-1 sm:ml-auto">
                    {a.dimensions.filter((d) => d.triggered).map((d, idx) => (
                      <Badge
                        key={`${a.notificationId}-${d.dimension}-${idx}`}
                        variant={Math.abs(d.deltaRate) >= 0.5 ? "destructive" : "secondary"}
                      >
                        {DIMENSION_LABEL[d.dimension] ?? d.dimension} {fmtPct(d.deltaRate)}
                      </Badge>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
