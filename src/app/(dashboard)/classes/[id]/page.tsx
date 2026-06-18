"use client";

import { useEffect, useState, use, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ArrowLeft, Plus, Calendar, XCircle, Pencil, CalendarPlus, ClipboardCheck, Eye, BookOpen, FileCheck } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { usePaginatedFetch, useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import { DepartedUserCell } from "@/components/departed-user-cell";
import { formatSeasonBadge } from "@/lib/course-mode";
import { toAccountType, ACCOUNT_TYPE_LABELS } from "@/lib/account-type-constants";
import type { ClassDetail, ScheduleRow, RemedialRow } from "./class-detail-types";
import { SCHEDULE_STATUS, CLASS_STATUS, REMEDIAL_STATUS, REMEDIAL_TYPE } from "./class-detail-types";
import { ScheduleCreateDialog } from "./schedule-create-dialog";
import { ScheduleEditDialog } from "./schedule-edit-dialog";
import { AttendanceDialog } from "./attendance-dialog";
import { AttendanceViewDialog } from "./attendance-view-dialog";
import { StudentList } from "./student-list";
import { BatchScheduleDialog } from "./batch-schedule-dialog";
import { HomeworkTab } from "./homework-tab";
import { HomeworkCreateDialog, type HomeworkEditData } from "./homework-create-dialog";
import { HomeworkDetailDialog, type HomeworkDetail } from "./homework-detail-dialog";

export default function ClassDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { mutate } = useMutation();
  const [cls, setCls] = useState<ClassDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const { data: schedules, total: scheduleTotal, fetchData: fetchSchedules } = usePaginatedFetch<ScheduleRow>();
  const [schedulePage, setSchedulePage] = useState(1);
  const [scheduleStatus, setScheduleStatus] = useState<number | "all">(0); // 默认显示未开始
  const [scheduleDialogOpen, setScheduleDialogOpen] = useState(false);
  const [batchDialogOpen, setBatchDialogOpen] = useState(false);
  const [editSchedule, setEditSchedule] = useState<ScheduleRow | null>(null);
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [attendanceSchedule, setAttendanceSchedule] = useState<ScheduleRow | null>(null);
  const [attendanceDialogOpen, setAttendanceDialogOpen] = useState(false);
  const [viewAttendanceSchedule, setViewAttendanceSchedule] = useState<ScheduleRow | null>(null);
  const [viewAttendanceOpen, setViewAttendanceOpen] = useState(false);
  // 从排课列表布置/查看作业
  const [hwFromSchedule, setHwFromSchedule] = useState<{ scheduleId: string } | null>(null);
  const [hwCreateOpen, setHwCreateOpen] = useState(false);
  const [hwDetailId, setHwDetailId] = useState<string | null>(null);
  const [hwDetailOpen, setHwDetailOpen] = useState(false);
  const [hwEditData, setHwEditData] = useState<HomeworkEditData | null>(null);
  const scheduleUrl = `/api/schedules?classId=${id}&page=${schedulePage}&pageSize=20${scheduleStatus !== "all" ? `&status=${scheduleStatus}` : ""}`;

  // 补课记录
  const [remedials, setRemedials] = useState<RemedialRow[]>([]);
  const [remedialTotal, setRemedialTotal] = useState(0);
  const [remedialPage, setRemedialPage] = useState(1);

  const loadRemedials = useCallback(() => {
    fetch(`/api/remedials?classId=${id}&page=${remedialPage}&pageSize=20`)
      .then((r) => r.json())
      .then((j) => {
        if (j.success) {
          setRemedials(j.data);
          setRemedialTotal(j.meta?.total || 0);
        }
      });
  }, [id, remedialPage]);

  useEffect(() => { loadRemedials(); }, [loadRemedials]);

  const remedialTotalPages = Math.ceil(remedialTotal / 20);

  function refreshClass() {
    fetch(`/api/classes/${id}`)
      .then(async (r) => ({ status: r.status, json: await r.json() }))
      .then(({ status, json }) => {
        if (status === 200 && json.success) {
          setCls(json.data);
          setLoadError(null);
        } else if (status === 404) {
          setCls(null);
          setLoadError(null);
        } else {
          setLoadError(json.error?.message || `加载失败 (HTTP ${status})`);
        }
      });
  }

  useEffect(() => {
    fetch(`/api/classes/${id}`)
      .then(async (r) => ({ status: r.status, json: await r.json() }))
      .then(({ status, json }) => {
        if (status === 200 && json.success) {
          setCls(json.data);
          setLoadError(null);
        } else if (status === 404) {
          setCls(null);
          setLoadError(null);
        } else {
          setLoadError(json.error?.message || `加载失败 (HTTP ${status})`);
        }
      })
      .catch((e) => setLoadError(e instanceof Error ? e.message : "网络错误"))
      .finally(() => setLoading(false));
  }, [id]);

  useEffect(() => {
    fetchSchedules(scheduleUrl);
  }, [fetchSchedules, scheduleUrl]);

  const refreshSchedules = useCallback(() => {
    fetchSchedules(scheduleUrl);
  }, [fetchSchedules, scheduleUrl]);

  async function handleCancelSchedule(scheduleId: string) {
    if (!confirm("确定取消该排课吗？")) return;
    const result = await mutate(`/api/schedules/${scheduleId}`, "PUT", { _action: "cancel" });
    if (!result) return;
    toast.success("已取消");
    refreshSchedules();
  }

  function openEditSchedule(s: ScheduleRow) {
    setEditSchedule(s);
    setEditDialogOpen(true);
  }

  if (loading) return <p className="text-center py-8 text-muted-foreground">加载中...</p>;
  if (loadError) return <p className="text-center py-8 text-destructive">加载失败：{loadError}</p>;
  if (!cls) return <p className="text-center py-8 text-muted-foreground">班级不存在</p>;
  const scheduleTotalPages = Math.ceil(scheduleTotal / 20);
  const st = CLASS_STATUS[cls.status] || { label: "未知", variant: "outline" as const };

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
        <Badge variant={st.variant} className="ml-2">{st.label}</Badge>
      </div>

      {/* 基础信息 */}
      <div className="grid gap-4 md:grid-cols-4">
        {([
          { label: "校区", value: cls.campus.name },
          {
            label: "课程",
            value: (() => {
              const acct = toAccountType(cls.accountType);
              // 现行体系：班级绑顶级品类 + 账户类型（正规课/假期课）
              if (acct && cls.category) {
                return (
                  <span className="inline-flex items-center gap-1.5">
                    <span>{cls.category.name}</span>
                    <Badge className="text-[10px] px-1.5 bg-sky-600 hover:bg-sky-600">
                      {ACCOUNT_TYPE_LABELS[acct]}
                    </Badge>
                  </span>
                );
              }
              // 历史课程：course + 季节学年
              return cls.course ? (
                <span className="inline-flex items-center gap-1.5">
                  <span>{cls.course.name}</span>
                  {cls.season && cls.seasonYear != null && (
                    <Badge variant="outline" className="text-[10px] px-1.5">
                      {formatSeasonBadge(cls.season, cls.seasonYear)}
                    </Badge>
                  )}
                </span>
              ) : "-";
            })(),
          },
          { label: "教师", value: cls.teachers.map((t) => `${t.user.nickname}(${t.type === 1 ? "主讲" : "助教"})`).join("、") || "-" },
          { label: "扣课时 / 教师课时 / 总课时 / 最大人数", value: `${cls.deduct}节 / ${cls.teacherDeduct}节 / ${cls.totalPeriod}节 / ${cls.maxStudent}人` },
        ]).map(({ label, value }) => (
          <Card key={label}>
            <CardContent className="pt-4">
              <p className="text-xs text-muted-foreground">{label}</p>
              <p className="font-medium">{value}</p>
            </CardContent>
          </Card>
        ))}
      </div>

      {/* 补充信息（教室、级别、日期） */}
      {(cls.classroom || cls.level || cls.startTime || cls.endTime) && (
        <div className="grid gap-4 md:grid-cols-4">
          {cls.classroom && (
            <Card>
              <CardContent className="pt-4">
                <p className="text-xs text-muted-foreground">教室</p>
                <p className="font-medium">{cls.classroom.name}</p>
              </CardContent>
            </Card>
          )}
          {cls.level && (
            <Card>
              <CardContent className="pt-4">
                <p className="text-xs text-muted-foreground">级别</p>
                <p className="font-medium">{cls.level}</p>
              </CardContent>
            </Card>
          )}
          {cls.startTime && (
            <Card>
              <CardContent className="pt-4">
                <p className="text-xs text-muted-foreground">开课日期</p>
                <p className="font-medium">{new Date(cls.startTime).toLocaleDateString("zh-CN", { timeZone: "UTC" })}</p>
              </CardContent>
            </Card>
          )}
          {cls.endTime && (
            <Card>
              <CardContent className="pt-4">
                <p className="text-xs text-muted-foreground">结课日期</p>
                <p className="font-medium">{new Date(cls.endTime).toLocaleDateString("zh-CN", { timeZone: "UTC" })}</p>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      <Tabs defaultValue="schedules" onValueChange={(v) => { if (v === "remedials") loadRemedials(); }}>
        <TabsList>
          <TabsTrigger value="schedules">排课列表 ({cls._count.schedules})</TabsTrigger>
          <TabsTrigger value="students">学生列表 ({cls._count.classStudents})</TabsTrigger>
          <TabsTrigger value="homeworks">作业管理 ({cls._count.homeworks})</TabsTrigger>
          <TabsTrigger value="remedials">补课记录 ({remedialTotal})</TabsTrigger>
        </TabsList>

        <TabsContent value="schedules" className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex gap-1">
              {([
                { value: "all" as const, label: "全部" },
                { value: 0, label: "未开始" },
                { value: 1, label: "已完成" },
                { value: 2, label: "已取消" },
              ] as const).map((tab) => (
                <Button
                  key={String(tab.value)}
                  variant={scheduleStatus === tab.value ? "default" : "ghost"}
                  size="sm"
                  className="h-7 text-xs"
                  onClick={() => { setScheduleStatus(tab.value); setSchedulePage(1); }}
                >
                  {tab.label}
                </Button>
              ))}
            </div>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => setBatchDialogOpen(true)}>
                <CalendarPlus className="mr-2 h-4 w-4" />批量排课
              </Button>
              <Button size="sm" onClick={() => setScheduleDialogOpen(true)}>
                <Plus className="mr-2 h-4 w-4" />单次排课
              </Button>
            </div>
          </div>

          {schedules.length === 0 ? (
            <EmptyState size="sm" icon={Calendar} title="暂无排课记录" />
          ) : (
            <div className="rounded-lg border overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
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
                    const sst = SCHEDULE_STATUS[s.status] || { label: "未知", variant: "outline" as const };
                    return (
                      <TableRow key={s.id}>
                        <TableCell>{new Date(s.scheduleDate).toLocaleDateString("zh-CN", { timeZone: "UTC" })}</TableCell>
                        <TableCell>{s.startTime} - {s.endTime}</TableCell>
                        <TableCell><DepartedUserCell user={s.teacher} /></TableCell>
                        <TableCell>{s.classroom?.name || "-"}</TableCell>
                        <TableCell className="text-center">{s._count.attendances}人</TableCell>
                        <TableCell><Badge variant={sst.variant}>{sst.label}</Badge></TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            {s.status === 0 && (
                              <>
                                <Button variant="ghost" size="sm" className="h-7 text-xs"
                                  onClick={() => { setAttendanceSchedule(s); setAttendanceDialogOpen(true); }}>
                                  <ClipboardCheck className="mr-1 h-3 w-3" />点名
                                </Button>
                                <Button variant="ghost" size="sm" className="h-7 text-xs"
                                  onClick={() => openEditSchedule(s)}>
                                  <Pencil className="mr-1 h-3 w-3" />编辑
                                </Button>
                                <Button variant="ghost" size="sm" className="h-7 text-xs text-destructive"
                                  onClick={() => handleCancelSchedule(s.id)}>
                                  <XCircle className="mr-1 h-3 w-3" />取消
                                </Button>
                              </>
                            )}
                            {s.status === 1 && (
                              <>
                                <Button variant="ghost" size="sm" className="h-7 text-xs"
                                  onClick={() => { setViewAttendanceSchedule(s); setViewAttendanceOpen(true); }}>
                                  <Eye className="mr-1 h-3 w-3" />查看考勤
                                </Button>
                                {s.homeworks && s.homeworks.length > 0 ? (
                                  <Button variant="ghost" size="sm" className="h-7 text-xs"
                                    onClick={() => { setHwDetailId(s.homeworks![0].id); setHwDetailOpen(true); }}>
                                    <FileCheck className="mr-1 h-3 w-3" />查看作业
                                  </Button>
                                ) : (
                                  <Button variant="ghost" size="sm" className="h-7 text-xs"
                                    onClick={() => { setHwFromSchedule({ scheduleId: s.id }); setHwCreateOpen(true); }}>
                                    <BookOpen className="mr-1 h-3 w-3" />布置作业
                                  </Button>
                                )}
                              </>
                            )}
                          </div>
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

        <TabsContent value="students">
          <StudentList
            classId={id}
            campusId={cls?.campus.id || ""}
            maxStudent={cls?.maxStudent || 0}
            deduct={cls?.deduct || 0}
            courseId={cls?.course?.id || ""}
            courseName={cls?.course?.name || ""}
            season={cls.season}
            seasonYear={cls.seasonYear}
            categoryId={cls.category?.id ?? null}
            accountType={cls.accountType}
            accountLabel={(() => { const a = toAccountType(cls.accountType); return a ? ACCOUNT_TYPE_LABELS[a] : null; })()}
          />
        </TabsContent>

        <TabsContent value="homeworks">
          <HomeworkTab classId={id} onCountChange={refreshClass} />
        </TabsContent>

        <TabsContent value="remedials" className="space-y-4">
          {remedials.length === 0 ? (
            <EmptyState size="sm" icon={CalendarPlus} title="暂无补课记录" />
          ) : (
            <div className="rounded-lg border overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>学生</TableHead>
                    <TableHead>缺课日期</TableHead>
                    <TableHead>类型</TableHead>
                    <TableHead>补课时间</TableHead>
                    <TableHead>状态</TableHead>
                    <TableHead className="text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {remedials.map((r) => {
                    const rst = REMEDIAL_STATUS[r.status] || { label: "未知", variant: "outline" as const };
                    return (
                      <TableRow key={r.id}>
                        <TableCell className="font-medium">{r.student.name}</TableCell>
                        <TableCell className="text-sm">
                          {r.attendance?.schedule
                            ? `${new Date(r.attendance.schedule.scheduleDate).toLocaleDateString("zh-CN", { timeZone: "UTC" })} ${r.attendance.schedule.startTime}`
                            : "-"}
                        </TableCell>
                        <TableCell className="text-sm">{REMEDIAL_TYPE[r.remedialType] || "未知"}</TableCell>
                        <TableCell className="text-sm">
                          {r.remedialType === 1 && r.schedule
                            ? `${new Date(r.schedule.scheduleDate).toLocaleDateString("zh-CN", { timeZone: "UTC" })} ${r.schedule.startTime}-${r.schedule.endTime}`
                            : r.remedialDate
                              ? `${new Date(r.remedialDate).toLocaleDateString("zh-CN", { timeZone: "UTC" })} ${r.startTime || ""}-${r.endTime || ""}`
                              : "-"}
                        </TableCell>
                        <TableCell><Badge variant={rst.variant}>{rst.label}</Badge></TableCell>
                        <TableCell className="text-right">
                          {r.status === 0 && (
                            <div className="flex justify-end gap-1">
                              {/* 单独补课保留手动完成按钮，插班补课由考勤自动完成 */}
                              {r.remedialType === 2 && (
                                <Button variant="ghost" size="sm" className="h-7 text-xs"
                                  onClick={async () => {
                                    if (!confirm(`确认「${r.student.name}」已完成单独补课？`)) return;
                                    const res = await fetch(`/api/remedials/${r.id}`, {
                                      method: "PUT",
                                      headers: { "Content-Type": "application/json" },
                                      body: JSON.stringify({ _action: "complete" }),
                                    });
                                    const j = await res.json();
                                    if (j.success) { toast.success("已标记补课完成"); loadRemedials(); }
                                    else toast.error(j.error?.message || "操作失败");
                                  }}>
                                  完成
                                </Button>
                              )}
                              {r.remedialType === 1 && (
                                <span className="text-[10px] text-muted-foreground leading-7">待考勤</span>
                              )}
                              <Button variant="ghost" size="sm" className="h-7 text-xs text-destructive"
                                onClick={async () => {
                                  if (!confirm("确定取消该补课安排？")) return;
                                  const res = await fetch(`/api/remedials/${r.id}`, {
                                    method: "PUT",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ _action: "cancel" }),
                                  });
                                  const j = await res.json();
                                  if (j.success) { toast.success("补课已取消"); loadRemedials(); }
                                  else toast.error(j.error?.message || "操作失败");
                                }}>
                                取消
                              </Button>
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}

          {remedialTotalPages > 1 && (
            <div className="flex justify-center gap-2">
              <Button variant="outline" size="sm" disabled={remedialPage <= 1}
                onClick={() => setRemedialPage((p) => p - 1)}>上一页</Button>
              <span className="flex items-center text-sm text-muted-foreground">{remedialPage} / {remedialTotalPages}</span>
              <Button variant="outline" size="sm" disabled={remedialPage >= remedialTotalPages}
                onClick={() => setRemedialPage((p) => p + 1)}>下一页</Button>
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

      {/* 排课编辑弹窗 */}
      <ScheduleEditDialog
        open={editDialogOpen}
        onOpenChange={setEditDialogOpen}
        schedule={editSchedule}
        onSuccess={refreshSchedules}
      />

      {/* 批量排课弹窗 */}
      <BatchScheduleDialog
        open={batchDialogOpen}
        onOpenChange={setBatchDialogOpen}
        classId={id}
        campusId={cls.campus.id}
        cls={cls}
        onSuccess={() => { refreshSchedules(); refreshClass(); }}
      />

      {/* 考勤点名弹窗 */}
      <AttendanceDialog
        open={attendanceDialogOpen}
        onOpenChange={setAttendanceDialogOpen}
        schedule={attendanceSchedule}
        classId={id}
        courseId={cls?.course?.id || ""}
        onSuccess={refreshSchedules}
      />

      {/* 查看考勤弹窗（含修改/撤销/补课） */}
      <AttendanceViewDialog
        open={viewAttendanceOpen}
        onOpenChange={setViewAttendanceOpen}
        schedule={viewAttendanceSchedule}
        classId={id}
        campusId={cls.campus.id}
        onRevoked={refreshSchedules}
      />

      {/* 从排课列表布置/修改作业弹窗 */}
      <HomeworkCreateDialog
        open={hwCreateOpen}
        onOpenChange={(v) => { setHwCreateOpen(v); if (!v) { setHwFromSchedule(null); setHwEditData(null); } }}
        classId={id}
        scheduleId={hwFromSchedule?.scheduleId}
        onCreated={() => { refreshClass(); refreshSchedules(); }}
        editData={hwEditData}
      />

      {/* 从排课列表查看作业弹窗 */}
      {hwDetailId && (
        <HomeworkDetailDialog
          open={hwDetailOpen}
          onOpenChange={setHwDetailOpen}
          homeworkId={hwDetailId}
          onUpdated={() => { refreshSchedules(); refreshClass(); }}
          onEdit={(detail: HomeworkDetail) => {
            setHwEditData({
              id: detail.id,
              title: detail.title,
              content: detail.content,
              contentFormat: detail.contentFormat,
              expiryDate: detail.expiryDate,
              requireImage: detail.requireImage,
              requireAudio: detail.requireAudio,
              requireVideo: detail.requireVideo,
              status: detail.status,
              scheduleId: detail.schedule?.id || null,
              studentIds: detail.students.map((s) => s.student.id),
            });
            setHwCreateOpen(true);
          }}
        />
      )}
    </div>
  );
}
