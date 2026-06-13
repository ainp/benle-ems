"use client";

import { useRouter } from "next/navigation";
import { AlertTriangle, ListChecks, RotateCcw } from "lucide-react";
import { HomeHeader } from "@/components/home/home-header";
import { StatCard, TrendChart } from "@/components/reports";
import { TodoCard, BarComparison } from "@/components/home/widgets";
import { placeholderKpis } from "@/components/home/placeholders";
import { useHomeSummary } from "@/hooks/use-home-summary";

/** 超级管理员首页：全公司健康度视角（全公司 KPI + 跨校区对比 + 异常监控 + 营收趋势） */
export default function AdminHomePage() {
  const router = useRouter();
  const { data, loading } = useHomeSummary("admin");

  return (
    <div className="space-y-6 p-6">
      <HomeHeader />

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

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <TodoCard
          label="对账异常"
          count={data?.alerts.find((a) => a.key === "reconcile-anomaly")?.count ?? 0}
          icon={AlertTriangle}
          tone={(data?.alerts.find((a) => a.key === "reconcile-anomaly")?.count ?? 0) > 0 ? "danger" : "default"}
          cta="处理"
          onClick={() => router.push("/finance?tab=reconcile")}
          loading={loading}
        />
        <TodoCard
          label="退款待审"
          count={data?.alerts.find((a) => a.key === "refund-pending")?.count ?? 0}
          icon={RotateCcw}
          tone={(data?.alerts.find((a) => a.key === "refund-pending")?.count ?? 0) > 0 ? "warning" : "default"}
          cta="审批"
          onClick={() => router.push("/finance?tab=refunds")}
          loading={loading}
        />
        <TodoCard
          label="调度任务失败"
          count={data?.alerts.find((a) => a.key === "job-failed")?.count ?? 0}
          icon={ListChecks}
          tone={(data?.alerts.find((a) => a.key === "job-failed")?.count ?? 0) > 0 ? "danger" : "default"}
          cta="查看"
          onClick={() => router.push("/admin/jobs")}
          loading={loading}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <BarComparison
          title="直营校区营收对比"
          data={(data?.directCampusComparison ?? []).map((c) => ({
            name: c.name,
            value: c.revenueYuan,
            secondary: { label: "在校学员", value: c.activeStudents },
          }))}
          formatValue={(v) => `¥${v.toLocaleString()}`}
          scrollAfter={9}
          loading={loading}
        />
        <BarComparison
          title="加盟商营收对比"
          data={(data?.franchiseComparison ?? []).map((c) => ({
            name: c.name,
            value: c.revenueYuan,
            secondary: { label: "在校学员", value: c.activeStudents },
          }))}
          formatValue={(v) => `¥${v.toLocaleString()}`}
          scrollAfter={12}
          loading={loading}
        />
      </div>

      <TrendChart
        title="近 7 天营收趋势（元）"
        data={(data?.revenueTrend ?? []).map((p) => ({ date: p.date.slice(5), value: p.value }))}
        height={260}
        loading={loading}
      />
    </div>
  );
}
