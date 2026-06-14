"use client";

import { useRouter } from "next/navigation";
import { FileCheck, RotateCcw, Scale, ShieldAlert, PieChart } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { HomeHeader } from "@/components/home/home-header";
import { StatCard } from "@/components/reports";
import { TodoCard, PieDistribution, DataList } from "@/components/home/widgets";
import { placeholderKpis } from "@/components/home/placeholders";
import { useHomeSummary } from "@/hooks/use-home-summary";

const TODO_ICONS = {
  "voucher-pending": FileCheck,
  "reconcile-anomaly": Scale,
  "refund-pending": RotateCcw,
  "period-refund-pending": ShieldAlert,
} as const;

const TODO_CTA = {
  "voucher-pending": "审核",
  "reconcile-anomaly": "处理",
  "refund-pending": "审批",
  "period-refund-pending": "审批",
} as const;

/** 财务首页：工作流视角（凭证待审/对账异常/退款审批/按期退 + 本月资金 + 三方支付分布） */
export default function FinanceHomePage() {
  const router = useRouter();
  const { data, loading } = useHomeSummary("finance");

  return (
    <div className="space-y-6 p-6">
      <HomeHeader />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {(data?.todos ?? Array.from({ length: 4 }, (_, i) => ({ key: `placeholder-${i}`, label: "—", count: 0, href: "#", tone: "default" as const }))).map((todo) => {
          const Icon = TODO_ICONS[todo.key as keyof typeof TODO_ICONS] ?? FileCheck;
          const cta = TODO_CTA[todo.key as keyof typeof TODO_CTA] ?? "处理";
          return (
            <TodoCard
              key={todo.key}
              label={todo.label}
              count={todo.count}
              icon={Icon}
              tone={todo.tone ?? "default"}
              cta={cta}
              onClick={() => router.push(todo.href)}
              loading={loading}
            />
          );
        })}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {(data?.kpis ?? placeholderKpis(4)).map((kpi, idx) => (
          <StatCard
            key={idx}
            label={kpi.label}
            value={kpi.value}
            unit={kpi.unit}
            hint={kpi.hint}
            loading={loading}
          />
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {data && data.channelDistribution.length > 0 ? (
          <PieDistribution
            title="本月三方支付占比"
            data={data.channelDistribution}
            formatValue={(v) => `¥${(v / 100).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
            loading={loading}
          />
        ) : (
          <div className="rounded-md border bg-card p-6">
            <h3 className="text-sm font-medium text-muted-foreground">本月三方支付占比</h3>
            {loading ? (
              <p className="mt-8 text-center text-sm text-muted-foreground">加载中...</p>
            ) : (
              <EmptyState size="sm" icon={PieChart} title="本月暂无入账记录" />
            )}
          </div>
        )}

        <DataList
          title="告警工单"
          items={(data?.alerts ?? []).map((a) => ({
            ...a,
            onClick: a.href ? () => router.push(a.href!) : undefined,
          }))}
          emptyText="暂无告警 — 审批拒退死锁 / 对账丢账均为空"
          loading={loading}
        />
      </div>
    </div>
  );
}
