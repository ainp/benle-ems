"use client";

import { useState, useRef, useEffect, useCallback } from "react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { HomeworkEditor } from "@/components/homework/homework-editor";
import { FileCheck } from "lucide-react";
import { toast } from "sonner";

/** 编辑模式下传入的作业数据 */
export interface HomeworkEditData {
  id: string;
  title: string;
  content: string | null;
  contentFormat: number;
  expiryDate: string | null;
  requireImage: boolean;
  requireAudio: boolean;
  requireVideo: boolean;
  status: number;
  scheduleId: string | null;
  /** 已分配的学生 ID 列表（编辑模式用于回显） */
  studentIds?: string[];
}

/** 已完成排课（用于下拉选择） */
interface CompletedSchedule {
  id: string;
  scheduleDate: string;
  startTime: string;
  endTime: string;
  teacher: { nickname: string } | null;
  _count: { attendances: number };
  homeworks?: { id: string; title: string }[];
}

/** 考勤中的学生 */
interface AttendanceStudent {
  studentId: string;
  studentName: string;
  status: number; // 1=到课 2=迟到 3=请假 4=缺课
}

interface HomeworkCreateDialogProps {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  classId: string;
  onCreated: () => void;
  /** 从排课列表进入时传入，自动选中该排课 */
  scheduleId?: string;
  /** 传入时为编辑模式 */
  editData?: HomeworkEditData | null;
}

const ATTENDANCE_STATUS_LABEL: Record<number, string> = {
  1: "到课", 2: "迟到", 3: "请假", 4: "缺课",
};

export function HomeworkCreateDialog({
  open, onOpenChange, classId, onCreated, scheduleId: propScheduleId, editData,
}: HomeworkCreateDialogProps) {
  const isEdit = !!editData;

  const [title, setTitle] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [requireImage, setRequireImage] = useState(false);
  const [requireAudio, setRequireAudio] = useState(false);
  const [requireVideo, setRequireVideo] = useState(false);
  const [status, setStatus] = useState(1);
  const [saving, setSaving] = useState(false);
  const contentRef = useRef<Record<string, unknown> | null>(null);
  const [editorKey, setEditorKey] = useState(0);

  // 排课选择
  const [completedSchedules, setCompletedSchedules] = useState<CompletedSchedule[]>([]);
  const [selectedScheduleId, setSelectedScheduleId] = useState<string>("");
  const [loadingSchedules, setLoadingSchedules] = useState(false);

  // 学生选择（从考勤记录）
  const [attendanceStudents, setAttendanceStudents] = useState<AttendanceStudent[]>([]);
  const [selectedStudentIds, setSelectedStudentIds] = useState<Set<string>>(new Set());
  const [loadingStudents, setLoadingStudents] = useState(false);

  // 加载已完成排课列表
  const loadCompletedSchedules = useCallback(() => {
    if (!classId) return;
    setLoadingSchedules(true);
    fetch(`/api/schedules?classId=${classId}&status=1&page=1&pageSize=100`)
      .then((r) => r.json())
      .then((j) => {
        if (j.success) {
          const sorted = (j.data || []).sort((a: CompletedSchedule, b: CompletedSchedule) =>
            b.scheduleDate.localeCompare(a.scheduleDate)
          );
          setCompletedSchedules(sorted);
        }
      })
      .finally(() => setLoadingSchedules(false));
  }, [classId]);

  // 加载选中排课的考勤学生
  const loadAttendanceStudents = useCallback((schedId: string, preSelectedIds?: string[]) => {
    if (!schedId) {
      setAttendanceStudents([]);
      setSelectedStudentIds(new Set());
      return;
    }
    setLoadingStudents(true);
    fetch(`/api/schedules/${schedId}/attendance`)
      .then((r) => r.json())
      .then((j) => {
        if (j.success && Array.isArray(j.data)) {
          const students: AttendanceStudent[] = j.data.map((a: { studentId: string; status: number; student: { id: string; name: string } }) => ({
            studentId: a.student.id,
            studentName: a.student.name,
            status: a.status,
          }));
          setAttendanceStudents(students);
          // 编辑模式：只选中已分配的学生；新建模式：全选
          if (preSelectedIds) {
            setSelectedStudentIds(new Set(preSelectedIds));
          } else {
            setSelectedStudentIds(new Set(students.map((s) => s.studentId)));
          }
        }
      })
      .finally(() => setLoadingStudents(false));
  }, []);

  // 弹窗打开时加载排课列表
  useEffect(() => {
    if (open) {
      loadCompletedSchedules();
    }
  }, [open, loadCompletedSchedules]);

  // 新建模式：从排课列表进入时自动选中
  useEffect(() => {
    if (open && propScheduleId && !isEdit) {
      setSelectedScheduleId(propScheduleId);
      loadAttendanceStudents(propScheduleId);
    }
  }, [open, propScheduleId, isEdit, loadAttendanceStudents]);

  // 编辑模式时填充表单
  useEffect(() => {
    if (open && editData) {
      setTitle(editData.title);
      setExpiryDate(editData.expiryDate ? editData.expiryDate.slice(0, 10) : "");
      setRequireImage(editData.requireImage);
      setRequireAudio(editData.requireAudio);
      setRequireVideo(editData.requireVideo);
      setStatus(editData.status);
      if (editData.contentFormat === 2 && editData.content) {
        try {
          contentRef.current = JSON.parse(editData.content);
        } catch {
          contentRef.current = null;
        }
      } else {
        contentRef.current = null;
      }
      setEditorKey((k) => k + 1);

      // 编辑模式：回显关联排课和学生
      if (editData.scheduleId) {
        setSelectedScheduleId(editData.scheduleId);
        loadAttendanceStudents(editData.scheduleId, editData.studentIds);
      }
    }
  }, [open, editData, loadAttendanceStudents]);

  function reset() {
    setTitle("");
    setExpiryDate("");
    setRequireImage(false);
    setRequireAudio(false);
    setRequireVideo(false);
    setStatus(1);
    contentRef.current = null;
    setEditorKey((k) => k + 1);
    setSelectedScheduleId("");
    setAttendanceStudents([]);
    setSelectedStudentIds(new Set());
  }

  function handleScheduleChange(schedId: string) {
    setSelectedScheduleId(schedId);
    loadAttendanceStudents(schedId);
  }

  function toggleSelectAll() {
    if (selectedStudentIds.size === attendanceStudents.length) {
      setSelectedStudentIds(new Set());
    } else {
      setSelectedStudentIds(new Set(attendanceStudents.map((s) => s.studentId)));
    }
  }

  function toggleStudent(studentId: string) {
    setSelectedStudentIds((prev) => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId);
      else next.add(studentId);
      return next;
    });
  }

  async function handleSubmit() {
    if (!title.trim()) { toast.error("请输入作业标题"); return; }
    if (!selectedScheduleId) { toast.error("请选择关联排课"); return; }
    if (selectedStudentIds.size === 0) { toast.error("请至少选择一名学生"); return; }

    setSaving(true);
    try {
      const body: Record<string, unknown> = {
        ...(isEdit ? {} : { classId }),
        title: title.trim(),
        content: contentRef.current ? JSON.stringify(contentRef.current) : undefined,
        contentFormat: contentRef.current ? 2 : 1,
        expiryDate: expiryDate || undefined,
        requireImage,
        requireAudio,
        requireVideo,
        status,
        scheduleId: selectedScheduleId,
        studentIds: Array.from(selectedStudentIds),
      };

      const url = isEdit ? `/api/homeworks/${editData!.id}` : "/api/homeworks";
      const method = isEdit ? "PUT" : "POST";

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (json.success) {
        toast.success(isEdit ? "修改成功" : (status === 1 ? "作业已发布" : "草稿已保存"));
        reset();
        onOpenChange(false);
        onCreated();
      } else {
        toast.error(json.error?.message || (isEdit ? "修改失败" : "创建失败"));
      }
    } finally {
      setSaving(false);
    }
  }

  const initialContent = isEdit && editData?.contentFormat === 2 && editData.content
    ? (() => { try { return JSON.parse(editData.content!); } catch { return undefined; } })()
    : undefined;

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) reset(); onOpenChange(v); }}>
      <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? "修改作业" : "布置作业"}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          {/* 排课选择 */}
          <div className="space-y-1.5">
            <Label>关联排课 *</Label>
            <Select
              value={selectedScheduleId}
              onValueChange={handleScheduleChange}
              disabled={loadingSchedules}
            >
              <SelectTrigger>
                <SelectValue placeholder={loadingSchedules ? "加载中..." : "请选择已完成的排课"} />
              </SelectTrigger>
              <SelectContent>
                {completedSchedules.map((s) => {
                  const hasHw = s.homeworks && s.homeworks.length > 0;
                  return (
                    <SelectItem key={s.id} value={s.id}>
                      <span className="flex items-center gap-1">
                        {hasHw && <FileCheck className="h-3.5 w-3.5 text-green-600 flex-shrink-0" />}
                        <span>
                          {new Date(s.scheduleDate).toLocaleDateString("zh-CN", { timeZone: "UTC" })}
                          {" "}{s.startTime}-{s.endTime}
                          {s.teacher ? ` (${s.teacher.nickname})` : ""}
                          {` · ${s._count.attendances}人`}
                        </span>
                      </span>
                    </SelectItem>
                  );
                })}
              </SelectContent>
            </Select>
          </div>

          {/* 学生选择（已选排课时显示） */}
          {selectedScheduleId && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label>布置学生 *（已选 {selectedStudentIds.size}/{attendanceStudents.length}）</Label>
                <Button variant="ghost" size="sm" className="h-6 text-xs" onClick={toggleSelectAll}>
                  {selectedStudentIds.size === attendanceStudents.length ? "取消全选" : "全选"}
                </Button>
              </div>
              {loadingStudents ? (
                <p className="text-sm text-muted-foreground">加载中...</p>
              ) : attendanceStudents.length === 0 ? (
                <p className="text-sm text-muted-foreground">该排课暂无考勤记录</p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-[160px] overflow-y-auto rounded-md border p-2">
                  {attendanceStudents.map((s) => (
                    <label key={s.studentId} className="flex items-center gap-2 cursor-pointer text-sm py-1">
                      <Checkbox
                        checked={selectedStudentIds.has(s.studentId)}
                        onCheckedChange={() => toggleStudent(s.studentId)}
                      />
                      <span>{s.studentName}</span>
                      <span className="text-xs text-muted-foreground">
                        ({ATTENDANCE_STATUS_LABEL[s.status] || "未知"})
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 标题 */}
          <div className="space-y-1.5">
            <Label>作业标题 *</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="请输入作业标题" />
          </div>

          {/* 内容编辑器 */}
          <div className="space-y-1.5">
            <Label>作业内容</Label>
            <HomeworkEditor
              key={editorKey}
              initialContent={initialContent}
              onChange={(json) => { contentRef.current = json; }}
              folder="homework/content"
              placeholder="请输入作业内容，可插入图片、音频、视频..."
            />
          </div>

          {/* 截止日期 */}
          <div className="space-y-1.5">
            <Label>截止日期</Label>
            <Input type="date" value={expiryDate} onChange={(e) => setExpiryDate(e.target.value)} />
          </div>

          {/* 提交要求 */}
          <div className="space-y-2">
            <Label>提交要求（学生需提交的内容类型）</Label>
            <div className="grid grid-cols-3 gap-3">
              {[
                { label: "图片", checked: requireImage, onChange: setRequireImage },
                { label: "音频", checked: requireAudio, onChange: setRequireAudio },
                { label: "视频", checked: requireVideo, onChange: setRequireVideo },
              ].map((item) => (
                <div key={item.label} className="flex items-center gap-2">
                  <Switch checked={item.checked} onCheckedChange={item.onChange} />
                  <span className="text-sm">{item.label}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <DialogFooter className="gap-2">
          {isEdit ? (
            <Button onClick={() => { handleSubmit(); }} disabled={saving}>
              {saving ? "保存中..." : "保存修改"}
            </Button>
          ) : (
            <>
              <Button variant="outline" onClick={() => { setStatus(0); handleSubmit(); }} disabled={saving}>
                保存草稿
              </Button>
              <Button onClick={() => { setStatus(1); handleSubmit(); }} disabled={saving}>
                {saving ? "保存中..." : "发布作业"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
