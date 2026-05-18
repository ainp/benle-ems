"use client";

import { useEffect, useState, useCallback } from "react";
import { BookOpen, CalendarDays, ClipboardList, GraduationCap } from "lucide-react";
import { StatCard } from "@/components/reports";
import { useCampusStore } from "@/hooks/use-campus";

interface Dashboard {
  todaySchedulesTotal: number;
  todaySchedulesDone: number;
  weekSchedulesTotal: number;
  pendingHomeworkCount: number;
}

export default function TeachingDashboardPage() {
  const { campusId } = useCampusStore();
  const [data, setData] = useState<Dashboard | null>(null);
  const [loading, setLoading] = useState(true);

  const query = campusId ? `?campusId=${campusId}` : "";

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch(`/api/reports/teaching/dashboard${query}`);
      const json = await r.json();
      if (json.success) setData(json.data);
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => { load(); }, [load]);

  const progress = data && data.todaySchedulesTotal > 0
    ? `${data.todaySchedulesDone} / ${data.todaySchedulesTotal}`
    : "—";
  const progressHint = data && data.todaySchedulesTotal > 0
    ? `${((data.todaySchedulesDone / data.todaySchedulesTotal) * 100).toFixed(0)}% 已点名`
    : "今日无课";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">教师工作台</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          teacher 角色仅看自己任教的班级；管理层可看全部
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="今日点名进度"
          value={progress}
          hint={progressHint}
          icon={ClipboardList}
          loading={loading}
        />
        <StatCard label="本周课次" value={data ? data.weekSchedulesTotal : "—"} hint="周一至周日" icon={CalendarDays} loading={loading} />
        <StatCard
          label="待批作业"
          value={data ? data.pendingHomeworkCount : "—"}
          hint="HomeworkStudent 状态=已提交"
          icon={BookOpen}
          loading={loading}
        />
        <StatCard label="班级数" value="—" hint="（Phase 2 接入）" icon={GraduationCap} loading={loading} />
      </div>
    </div>
  );
}
