"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Loader2, Undo2, CalendarPlus, ClipboardCheck } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { toast } from "sonner";
import type { ScheduleRow, AttendanceRow } from "./class-detail-types";
import { ATTENDANCE_STATUS } from "./class-detail-types";
import { RemedialDialog } from "./remedial-dialog";

interface AttendanceViewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  schedule: ScheduleRow | null;
  classId: string;
  campusId: string;
  onRevoked?: () => void;
}

export function AttendanceViewDialog({ open, onOpenChange, schedule, classId, campusId, onRevoked }: AttendanceViewDialogProps) {
  const [attendances, setAttendances] = useState<AttendanceRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [modifications, setModifications] = useState<Map<string, number>>(new Map());
  const originalRef = useRef<Map<string, number>>(new Map());

  // 补课对话框状态
  const [remedialAttendance, setRemedialAttendance] = useState<AttendanceRow | null>(null);
  const [remedialDialogOpen, setRemedialDialogOpen] = useState(false);

  const load = useCallback(() => {
    if (!schedule || !open) return;
    setLoading(true);
    setModifications(new Map());
    fetch(`/api/schedules/${schedule.id}/attendance`)
      .then((r) => r.json())
      .then((j) => {
        if (j.success) {
          setAttendances(j.data);
          const orig = new Map<string, number>();
          j.data.forEach((a: AttendanceRow) => orig.set(a.id, a.status));
          originalRef.current = orig;
        }
      })
      .finally(() => setLoading(false));
  }, [schedule, open]);

  useEffect(() => { load(); }, [load]);

  function getDisplayStatus(a: AttendanceRow): number {
    return modifications.has(a.id) ? modifications.get(a.id)! : a.status;
  }

  function toggleStatus(attendanceId: string, currentDisplay: number) {
    const newStatus = currentDisplay >= 4 ? 1 : currentDisplay + 1;
    setModifications((prev) => {
      const next = new Map(prev);
      if (originalRef.current.get(attendanceId) === newStatus) {
        next.delete(attendanceId);
      } else {
        next.set(attendanceId, newStatus);
      }
      return next;
    });
  }

  async function handleSave() {
    if (!schedule || modifications.size === 0) return;
    setSaving(true);
    let successCount = 0;
    let lastError = "";

    for (const [attendanceId, newStatus] of modifications) {
      try {
        const res = await fetch(`/api/schedules/${schedule.id}/attendance`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ _action: "modify", attendanceId, newStatus }),
        });
        const j = await res.json();
        if (j.success) {
          successCount++;
        } else {
          lastError = j.error?.message || "修改失败";
        }
      } catch {
        lastError = "网络错误";
      }
    }

    setSaving(false);
    if (successCount === modifications.size) {
      toast.success(`已修改 ${successCount} 条考勤记录`);
      load();
    } else if (successCount > 0) {
      toast.warning(`${successCount} 条成功，部分失败：${lastError}`);
      load();
    } else {
      toast.error(lastError);
    }
  }

  async function handleRevoke() {
    if (!schedule) return;
    if (!confirm("确定撤销该排课的全部考勤吗？\n将回滚所有课时扣减，排课恢复为【未开始】状态。")) return;

    setRevoking(true);
    try {
      const res = await fetch(`/api/schedules/${schedule.id}/attendance`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ _action: "revoke" }),
      });
      const j = await res.json();
      if (j.success) {
        toast.success(`已撤销 ${j.data.revoked} 条考勤记录，排课恢复为未开始`);
        onOpenChange(false);
        onRevoked?.();
      } else {
        toast.error(j.error?.message || "撤销失败");
      }
    } catch {
      toast.error("网络错误");
    } finally {
      setRevoking(false);
    }
  }

  // 判断是否可安排补课：请假/缺课 且 无有效补课记录
  function canArrangeRemedial(a: AttendanceRow): boolean {
    const displayStatus = getDisplayStatus(a);
    if (displayStatus !== 3 && displayStatus !== 4) return false;
    if (a.remedials && a.remedials.length > 0) return false;
    return true;
  }

  // 判断是否已有补课
  function hasRemedial(a: AttendanceRow): boolean {
    return (a.remedials?.length ?? 0) > 0;
  }

  const stats = { present: 0, late: 0, leave: 0, absent: 0 };
  for (const a of attendances) {
    const s = getDisplayStatus(a);
    if (s === 1) stats.present++;
    else if (s === 2) stats.late++;
    else if (s === 3) stats.leave++;
    else if (s === 4) stats.absent++;
  }

  const hasChanges = modifications.size > 0;

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col">
          <DialogHeader>
            <DialogTitle>考勤详情</DialogTitle>
            {schedule && (
              <p className="text-sm text-muted-foreground">
                {new Date(schedule.scheduleDate).toLocaleDateString("zh-CN", { timeZone: "UTC" })}{" "}
                {schedule.startTime}-{schedule.endTime}
                <span className="ml-2">
                  到课 {stats.present} | 迟到 {stats.late} | 请假 {stats.leave} | 缺课 {stats.absent}
                </span>
              </p>
            )}
          </DialogHeader>

          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : attendances.length === 0 ? (
            <EmptyState size="sm" icon={ClipboardCheck} title="暂无考勤记录" />
          ) : (
            <>
              <p className="text-xs text-muted-foreground">点击状态可修改考勤，修改后点【保存修改】生效</p>
              <div className="flex-1 overflow-y-auto rounded-lg border" style={{ maxHeight: "calc(85vh - 280px)" }}>
                <Table>
                  <TableHeader className="sticky top-0 z-10 bg-background">
                    <TableRow>
                      <TableHead>学生</TableHead>
                      <TableHead className="text-center w-24">状态</TableHead>
                      <TableHead className="text-center w-24">扣课时</TableHead>
                      <TableHead>备注/补课</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {attendances.map((a) => {
                      const displayStatus = getDisplayStatus(a);
                      const st = ATTENDANCE_STATUS[displayStatus];
                      const isModified = modifications.has(a.id);
                      return (
                        <TableRow key={a.id} className={isModified ? "bg-yellow-50 dark:bg-yellow-950/20" : ""}>
                          <TableCell className="font-medium">{a.student.name}</TableCell>
                          <TableCell className="text-center">
                            {st && (
                              <Badge
                                variant={st.variant}
                                className={`cursor-pointer select-none ${isModified ? "ring-2 ring-yellow-400" : ""}`}
                                onClick={() => toggleStatus(a.id, displayStatus)}
                              >
                                {st.label}
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell className="text-center">
                            {isModified
                              ? (displayStatus === 1 || displayStatus === 2 ? schedule?.deduct || 0 : 0)
                              : a.deduct
                            }
                          </TableCell>
                          <TableCell>
                            {canArrangeRemedial(a) ? (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-6 text-xs"
                                onClick={() => { setRemedialAttendance(a); setRemedialDialogOpen(true); }}
                              >
                                <CalendarPlus className="mr-1 h-3 w-3" />安排补课
                              </Button>
                            ) : hasRemedial(a) ? (
                              <Badge variant="secondary" className="text-xs">
                                {a.remedials?.[0]?.status === 0 ? "待补课" : "已补课"}
                              </Badge>
                            ) : (
                              <span className="text-sm text-muted-foreground">{a.remark || "-"}</span>
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            </>
          )}

          <DialogFooter className="flex justify-between sm:justify-between">
            <Button
              variant="destructive"
              size="sm"
              onClick={handleRevoke}
              disabled={revoking || loading || attendances.length === 0}
            >
              {revoking ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : <Undo2 className="mr-1 h-3.5 w-3.5" />}
              撤销全部考勤
            </Button>
            <div className="flex gap-2">
              {hasChanges && (
                <Button onClick={handleSave} disabled={saving}>
                  {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  保存修改 ({modifications.size})
                </Button>
              )}
              <Button variant="outline" onClick={() => onOpenChange(false)}>关闭</Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 安排补课对话框 */}
      <RemedialDialog
        open={remedialDialogOpen}
        onOpenChange={setRemedialDialogOpen}
        attendance={remedialAttendance}
        schedule={schedule}
        classId={classId}
        campusId={campusId}
        onSuccess={load}
      />
    </>
  );
}
