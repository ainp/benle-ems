"use client";

import { useRouter } from "next/navigation";
import { BookOpen, CalendarOff } from "lucide-react";
import { HomeHeader } from "@/components/home/home-header";
import { StatCard } from "@/components/reports";
import { TodaySchedule, TodoCard, DataList } from "@/components/home/widgets";
import { placeholderKpis } from "@/components/home/placeholders";
import { useHomeSummary } from "@/hooks/use-home-summary";

/** 教师首页：教学日程视角（今日课表 + 未批作业 + 本周到课率 + 缺勤预警） */
export default function TeacherHomePage() {
  const router = useRouter();
  const { data, loading } = useHomeSummary("teacher");

  return (
    <div className="space-y-6 p-6">
      <HomeHeader />

      <TodaySchedule
        items={(data?.todaySchedule ?? []).map((s) => ({
          ...s,
          onClick: s.href ? () => router.push(s.href!) : undefined,
        }))}
        loading={loading}
        actionText="点名"
        emptyText="今日无课"
      />

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <TodoCard
          label="未批作业"
          count={data?.todos.find((t) => t.key === "homework-pending")?.count ?? 0}
          icon={BookOpen}
          tone="warning"
          cta="批改"
          onClick={() => router.push("/classes")}
          loading={loading}
        />
        <TodoCard
          label="累计缺勤学员"
          count={data?.todos.find((t) => t.key === "leave-pending")?.count ?? 0}
          icon={CalendarOff}
          tone={(data?.todos.find((t) => t.key === "leave-pending")?.count ?? 0) > 0 ? "warning" : "default"}
          cta="查看"
          onClick={() => router.push("/classes")}
          loading={loading}
        />
        {(data?.kpis ?? placeholderKpis(2)).map((kpi, idx) => (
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
        <DataList
          title="本周课表预览"
          items={(data?.weeklySchedule ?? []).map((s) => ({
            ...s,
            onClick: s.href ? () => router.push(s.href!) : undefined,
          }))}
          emptyText="本周无课"
          loading={loading}
        />
        <DataList
          title="累计缺勤预警"
          items={(data?.studentAlerts ?? []).map((s) => ({
            ...s,
            onClick: s.href ? () => router.push(s.href!) : undefined,
          }))}
          emptyText="近 14 天无学员累计缺勤 ≥2"
          loading={loading}
        />
      </div>
    </div>
  );
}
