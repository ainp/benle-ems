"use client";

import { useEffect, useState, useCallback } from "react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";
import { CheckCircle2, Loader2, Users } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import type { ScheduleRow, StudentRow } from "./class-detail-types";
import { ATTENDANCE_STATUS } from "./class-detail-types";

interface AttendanceRecord {
  status: number; // 1=到课 2=迟到 3=请假 4=缺课
  remark: string;
}

interface AttendanceDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  schedule: ScheduleRow | null;
  classId: string;
  courseId: string;
  onSuccess: () => void;
}

export function AttendanceDialog({ open, onOpenChange, schedule, classId, courseId, onSuccess }: AttendanceDialogProps) {
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [records, setRecords] = useState<Map<string, AttendanceRecord>>(new Map());
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // 记录哪些学生是补课插班的
  const [remedialStudentIds, setRemedialStudentIds] = useState<Set<string>>(new Set());

  // 打开时加载班级学生列表 + 插班补课学生
  const loadStudents = useCallback(async () => {
    if (!classId || !open || !schedule) return;
    setLoading(true);
    try {
      // 并行加载：班级在读学生 + 该排课的插班补课学生
      const [studentsRes, remedialRes] = await Promise.all([
        fetch(`/api/classes/${classId}/students`).then((r) => r.json()),
        fetch(`/api/remedials?scheduleId=${schedule.id}&status=0&remedialType=1&pageSize=50`).then((r) => r.json()),
      ]);

      const list: StudentRow[] = studentsRes.success ? studentsRes.data : [];
      const existingIds = new Set(list.map((s) => s.id));
      const remedialIds = new Set<string>();

      // 合并插班补课学生（不在当前班级的学生）
      const newStudentIds: string[] = [];
      if (remedialRes.success && remedialRes.data) {
        for (const rem of remedialRes.data) {
          remedialIds.add(rem.studentId);
          if (!existingIds.has(rem.studentId)) {
            newStudentIds.push(rem.studentId);
            list.push({
              id: rem.studentId,
              name: rem.student?.name || "未知",
              mobile: rem.student?.mobile || null,
              totalPeriod: 0,
              remainPeriod: 0,
            });
          }
        }
      }

      // 对插班学生查课时余额
      if (newStudentIds.length > 0 && courseId) {
        const balanceResults = await Promise.all(
          newStudentIds.map((sid) =>
            fetch(`/api/class-hours?studentId=${sid}&courseId=${courseId}&page=1&pageSize=100`)
              .then((r) => r.json())
              .then((j) => {
                if (!j.success) return { sid, total: 0, remain: 0 };
                const rows = j.data || [];
                const total = rows.reduce((s: number, r: { period: number }) => s + r.period, 0);
                const remain = rows.reduce((s: number, r: { periodRemains: number }) => s + r.periodRemains, 0);
                return { sid, total, remain };
              })
              .catch(() => ({ sid, total: 0, remain: 0 })),
          ),
        );
        for (const b of balanceResults) {
          const stu = list.find((s) => s.id === b.sid);
          if (stu) { stu.totalPeriod = b.total; stu.remainPeriod = b.remain; }
        }
      }

      setRemedialStudentIds(remedialIds);
      setStudents(list);
      // 默认所有学生为"到课"
      const map = new Map<string, AttendanceRecord>();
      list.forEach((s) => map.set(s.id, { status: 1, remark: "" }));
      setRecords(map);
    } finally {
      setLoading(false);
    }
  }, [classId, open, schedule, courseId]);

  useEffect(() => { loadStudents(); }, [loadStudents]);

  // 切换考勤状态（循环 1→2→3→4→1）
  function toggleStatus(studentId: string) {
    setRecords((prev) => {
      const next = new Map(prev);
      const r = next.get(studentId);
      if (r) {
        const newStatus = r.status >= 4 ? 1 : r.status + 1;
        next.set(studentId, { ...r, status: newStatus });
      }
      return next;
    });
  }

  // 更新备注
  function updateRemark(studentId: string, remark: string) {
    setRecords((prev) => {
      const next = new Map(prev);
      const r = next.get(studentId);
      if (r) next.set(studentId, { ...r, remark });
      return next;
    });
  }

  // 全部到课
  function setAllPresent() {
    setRecords((prev) => {
      const next = new Map(prev);
      for (const [id, r] of next) {
        next.set(id, { ...r, status: 1 });
      }
      return next;
    });
  }

  // 提交考勤
  async function handleSubmit() {
    if (!schedule) return;
    const recordsArr = Array.from(records.entries()).map(([studentId, r]) => ({
      studentId,
      status: r.status,
      deduct: (r.status === 1 || r.status === 2) ? schedule.deduct : 0,
      remark: r.remark || undefined,
    }));

    setSubmitting(true);
    try {
      const res = await fetch(`/api/schedules/${schedule.id}/attendance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ records: recordsArr }),
      });
      const j = await res.json();
      if (j.success) {
        toast.success(`考勤提交成功，共 ${recordsArr.length} 人`);
        onOpenChange(false);
        onSuccess();
      } else {
        toast.error(j.error?.message || "考勤提交失败");
      }
    } catch {
      toast.error("网络错误");
    } finally {
      setSubmitting(false);
    }
  }

  // 统计
  const stats = { present: 0, late: 0, leave: 0, absent: 0 };
  let deductTotal = 0;
  for (const r of records.values()) {
    if (r.status === 1) stats.present++;
    else if (r.status === 2) stats.late++;
    else if (r.status === 3) stats.leave++;
    else if (r.status === 4) stats.absent++;
    if (r.status === 1 || r.status === 2) deductTotal += schedule?.deduct || 0;
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col">
        <DialogHeader>
          <DialogTitle>考勤点名</DialogTitle>
          {schedule && (
            <p className="text-sm text-muted-foreground">
              {new Date(schedule.scheduleDate).toLocaleDateString("zh-CN", { timeZone: "UTC" })}{" "}
              {schedule.startTime}-{schedule.endTime}
              <span className="ml-2">每次扣 {schedule.deduct} 课时</span>
            </p>
          )}
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
          </div>
        ) : students.length === 0 ? (
          <EmptyState size="sm" icon={Users} title="该班级暂无在读学生" />
        ) : (
          <>
            <div className="flex items-center justify-between">
              <Button variant="outline" size="sm" onClick={setAllPresent}>
                <CheckCircle2 className="mr-1 h-3.5 w-3.5" />全部到课
              </Button>
              <p className="text-xs text-muted-foreground">
                到课 {stats.present} | 迟到 {stats.late} | 请假 {stats.leave} | 缺课 {stats.absent}
                <span className="ml-2">扣课时合计：{deductTotal} 节</span>
              </p>
            </div>

            <div className="flex-1 overflow-y-auto rounded-lg border" style={{ maxHeight: "calc(85vh - 260px)" }}>
              <Table>
                <TableHeader className="sticky top-0 z-10 bg-background">
                  <TableRow>
                    <TableHead>学生</TableHead>
                    <TableHead className="text-center w-24">剩余课时</TableHead>
                    <TableHead className="text-center w-24">状态</TableHead>
                    <TableHead className="w-36">备注</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {students.map((s) => {
                    const r = records.get(s.id);
                    const st = r ? ATTENDANCE_STATUS[r.status] : null;
                    const lowBalance = s.remainPeriod <= 0;
                    return (
                      <TableRow key={s.id}>
                        <TableCell className="font-medium">
                          {s.name}
                          {remedialStudentIds.has(s.id) && (
                            <Badge variant="secondary" className="ml-1 text-[10px] px-1 py-0">补课</Badge>
                          )}
                        </TableCell>
                        <TableCell className="text-center">
                          <span className={lowBalance ? "text-destructive font-semibold" : ""}>
                            {s.remainPeriod}
                          </span>
                        </TableCell>
                        <TableCell className="text-center">
                          {st && (
                            <Badge
                              variant={st.variant}
                              className="cursor-pointer select-none"
                              onClick={() => toggleStatus(s.id)}
                            >
                              {st.label}
                            </Badge>
                          )}
                        </TableCell>
                        <TableCell>
                          <Input
                            placeholder="备注"
                            className="h-7 text-xs"
                            value={r?.remark || ""}
                            onChange={(e) => updateRemark(s.id, e.target.value)}
                          />
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          </>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleSubmit} disabled={submitting || students.length === 0}>
            {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            确认提交
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
