"use client";

import { useEffect, useState, use, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ArrowLeft, Plus, Calendar, XCircle } from "lucide-react";
import { usePaginatedFetch, useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import type { ClassDetail, ScheduleRow } from "./class-detail-types";
import { DOW_NAMES, SCHEDULE_STATUS } from "./class-detail-types";
import { ScheduleCreateDialog } from "./schedule-create-dialog";

export default function ClassDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { mutate } = useMutation();
  const [cls, setCls] = useState<ClassDetail | null>(null);
  const [loading, setLoading] = useState(true);

  const { data: schedules, total: scheduleTotal, fetchData: fetchSchedules } = usePaginatedFetch<ScheduleRow>();
  const [schedulePage, setSchedulePage] = useState(1);
  const [scheduleDialogOpen, setScheduleDialogOpen] = useState(false);
  const scheduleUrl = `/api/schedules?classId=${id}&page=${schedulePage}&pageSize=20`;

  useEffect(() => {
    fetch(`/api/classes/${id}`)
      .then((r) => r.json())
      .then((j) => { if (j.success) setCls(j.data); })
      .finally(() => setLoading(false));
  }, [id]);

  useEffect(() => {
    fetchSchedules(scheduleUrl);
  }, [id, schedulePage, fetchSchedules]);

  const refreshSchedules = useCallback(() => {
    fetchSchedules(scheduleUrl);
  }, [fetchSchedules, scheduleUrl]);

  async function handleCancelSchedule(scheduleId: string) {
    if (!confirm("确定取消该排课吗？")) return;
    const result = await mutate(`/api/schedules/${scheduleId}`, "PUT", { _action: "cancel" });
    if (result) {
      toast.success("已取消");
      refreshSchedules();
    } else {
      toast.error("取消失败");
    }
  }

  if (loading) return <p className="text-center py-8 text-muted-foreground">加载中...</p>;
  if (!cls) return <p className="text-center py-8 text-muted-foreground">班级不存在</p>;
  const scheduleTotalPages = Math.ceil(scheduleTotal / 20);

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Button variant="ghost" size="icon" onClick={() => router.back()}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div>
          <h1 className="text-2xl font-semibold">{cls.name}</h1>
          <p className="text-sm text-muted-foreground font-mono">{cls.no}</p>
        </div>
        <Badge variant={cls.status === 1 ? "default" : "secondary"} className="ml-2">
          {cls.status === 1 ? "开课" : "结课"}
        </Badge>
      </div>

      {/* 基础信息 */}
      <div className="grid gap-4 md:grid-cols-4">
        {[
          ["校区", cls.campus.name],
          ["课程", cls.course?.name || "-"],
          ["教师", cls.teachers.map((t) => t.user.nickname).join("、") || "-"],
          ["每次扣课时 / 最大人数", `${cls.deduct}节 / ${cls.maxStudent}人`],
        ].map(([label, value]) => (
          <Card key={label}>
            <CardContent className="pt-4">
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className="font-medium">{value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      <Tabs defaultValue="schedules">
        <TabsList>
          <TabsTrigger value="schedules">排课列表 ({cls._count.schedules})</TabsTrigger>
          <TabsTrigger value="templates">排课模板 ({cls.templates.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="schedules" className="space-y-4">
          <div className="flex justify-end">
            <Button onClick={() => setScheduleDialogOpen(true)}>
              <Plus className="mr-2 h-4 w-4" />新增排课
            </Button>
          </div>

          {schedules.length === 0 ? (
            <div className="text-center py-8">
              <Calendar className="mx-auto h-10 w-10 text-muted-foreground/50" />
              <p className="mt-2 text-muted-foreground">暂无排课记录</p>
            </div>
          ) : (
            <div className="rounded-md border overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>日期</TableHead>
                    <TableHead>时间</TableHead>
                    <TableHead>主讲</TableHead>
                    <TableHead>教室</TableHead>
                    <TableHead className="text-center">考勤</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead className="text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {schedules.map((s) => {
                    const st = SCHEDULE_STATUS[s.status] || { label: "未知", variant: "outline" as const };
                    return (
                      <TableRow key={s.id}>
                        <TableCell>{new Date(s.scheduleDate).toLocaleDateString("zh-CN")}</TableCell>
                        <TableCell>{s.startTime} - {s.endTime}</TableCell>
                        <TableCell>{s.teacher?.nickname || "-"}</TableCell>
                        <TableCell>{s.classroom?.name || "-"}</TableCell>
                        <TableCell className="text-center">{s._count.attendances}人</TableCell>
                        <TableCell><Badge variant={st.variant}>{st.label}</Badge></TableCell>
                        <TableCell className="text-right">
                          {s.status === 0 && (
                            <Button variant="ghost" size="sm" className="h-7 text-xs text-destructive"
                              onClick={() => handleCancelSchedule(s.id)}>
                              <XCircle className="mr-1 h-3 w-3" />取消
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}

          {scheduleTotalPages > 1 && (
            <div className="flex justify-center gap-2">
              <Button variant="outline" size="sm" disabled={schedulePage <= 1}
                onClick={() => setSchedulePage((p) => p - 1)}>上一页</Button>
              <span className="flex items-center text-sm text-muted-foreground">{schedulePage} / {scheduleTotalPages}</span>
              <Button variant="outline" size="sm" disabled={schedulePage >= scheduleTotalPages}
                onClick={() => setSchedulePage((p) => p + 1)}>下一页</Button>
            </div>
          )}
        </TabsContent>

        <TabsContent value="templates" className="space-y-4">
          {cls.templates.length === 0 ? (
            <p className="text-center text-muted-foreground py-8">暂无排课模板</p>
          ) : (
            <div className="space-y-2">
              {cls.templates.map((t) => (
                <div key={t.id} className="flex items-center justify-between rounded-md bg-muted/50 px-4 py-3">
                  <div>
                    <p className="text-sm font-medium">
                      {DOW_NAMES[t.dayOfWeek]} {t.startTime}-{t.endTime}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      每{t.intervalTimes === 1 ? "" : t.intervalTimes}周一次
                      {t.teacher && ` · 主讲: ${t.teacher.nickname}`}
                      {t.assistant && ` · 助教: ${t.assistant.nickname}`}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </TabsContent>
      </Tabs>

      {/* 排课创建弹窗 */}
      <ScheduleCreateDialog
        open={scheduleDialogOpen}
        onOpenChange={setScheduleDialogOpen}
        cls={cls}
        classId={id}
        onCreated={refreshSchedules}
      />
    </div>
  );
}
