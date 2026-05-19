"use client";

import { useRouter } from "next/navigation";
import { CalendarClock, RotateCcw } from "lucide-react";
import { HomeHeader } from "@/components/home/home-header";
import { StatCard } from "@/components/reports";
import { TodaySchedule, TodoCard, DataList } from "@/components/home/widgets";
import { placeholderKpis } from "@/components/home/placeholders";
import { useHomeSummary } from "@/hooks/use-home-summary";

/** 校区管理员首页：本校区运营视角（KPI + 今日课表 + 待办 + 学员预警） */
export default function CampusHomePage() {
  const router = useRouter();
  const { data, loading } = useHomeSummary("campus");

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

      <TodaySchedule
        items={(data?.todaySchedule ?? []).map((s) => ({
          ...s,
          onClick: s.href ? () => router.push(s.href!) : undefined,
        }))}
        loading={loading}
        emptyText="今日校区无课"
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <TodoCard
          label="待安排补课"
          count={data?.todos.find((t) => t.key === "pending-remedial")?.count ?? 0}
          icon={CalendarClock}
          tone={(data?.todos.find((t) => t.key === "pending-remedial")?.count ?? 0) > 0 ? "warning" : "default"}
          cta="处理"
          onClick={() => router.push("/remedials")}
          loading={loading}
        />
        <TodoCard
          label="退款待审"
          count={data?.todos.find((t) => t.key === "refund-pending")?.count ?? 0}
          icon={RotateCcw}
          tone={(data?.todos.find((t) => t.key === "refund-pending")?.count ?? 0) > 0 ? "warning" : "default"}
          cta="审批"
          onClick={() => router.push("/finance?tab=refunds")}
          loading={loading}
        />
      </div>

      <DataList
        title="学员预警"
        items={(data?.studentWarnings ?? []).map((w) => ({
          ...w,
          onClick: w.href ? () => router.push(w.href!) : undefined,
        }))}
        emptyText="近 14 天无累计缺勤 + 课时余额正常"
        loading={loading}
      />
    </div>
  );
}
