"use client";

import { useEffect, useState } from "react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { AttendanceRow, ScheduleRow } from "./class-detail-types";
import { ATTENDANCE_STATUS } from "./class-detail-types";

interface RemedialDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  attendance: AttendanceRow | null;
  schedule: ScheduleRow | null; // 原排课
  classId: string;
  campusId: string;
  onSuccess: () => void;
}

// 用于排课选择下拉列表的简化类型
interface ScheduleOption {
  id: string;
  scheduleDate: string;
  startTime: string;
  endTime: string;
  deduct: number;
  class: { id: string; name: string } | null;
  teacher: { nickname: string } | null;
  classroom: { name: string } | null;
}

export function RemedialDialog({
  open, onOpenChange, attendance, schedule, classId, campusId, onSuccess,
}: RemedialDialogProps) {
  const [type, setType] = useState<"1" | "2">("1"); // 1=插班 2=单独
  const [targetScheduleId, setTargetScheduleId] = useState("");
  const [remedialDate, setRemedialDate] = useState("");
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [remark, setRemark] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // 加载同班级的未来排课（插班用）
  const [futureSchedules, setFutureSchedules] = useState<ScheduleOption[]>([]);
  const [loadingSchedules, setLoadingSchedules] = useState(false);

  useEffect(() => {
    if (!open || !campusId) return;
    setLoadingSchedules(true);
    const today = new Date().toISOString().slice(0, 10);
    const params = new URLSearchParams({
      campusId,
      status: "0",
      startDate: today,
      page: "1",
      pageSize: "100",
    });
    fetch(`/api/schedules?${params}`)
      .then((r) => r.json())
      .then((j) => { if (j.success) setFutureSchedules(j.data); })
      .finally(() => setLoadingSchedules(false));
  }, [open, campusId]);

  const availableSchedules = futureSchedules.filter(
    (s) => !s.class?.id || s.class.id !== classId,
  );

  // 重置表单
  useEffect(() => {
    if (open) {
      setType("1");
      setTargetScheduleId("");
      setRemedialDate("");
      setStartTime("");
      setEndTime("");
      setRemark("");
    }
  }, [open]);

  async function handleSubmit() {
    if (!attendance || !schedule) return;

    const body: Record<string, unknown> = {
      attendanceId: attendance.id,
      studentId: attendance.studentId,
      remedialType: Number(type),
      remark: remark || undefined,
    };

    if (type === "1") {
      if (!targetScheduleId) { toast.error("请选择目标排课"); return; }
      body.scheduleId = targetScheduleId;
    } else {
      if (!remedialDate || !startTime || !endTime) { toast.error("请填写补课日期和时间"); return; }
      body.remedialDate = remedialDate;
      body.startTime = startTime;
      body.endTime = endTime;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/remedials", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await res.json();
      if (j.success) {
        toast.success("补课安排已创建");
        onOpenChange(false);
        onSuccess();
      } else {
        toast.error(j.error?.message || "创建失败");
      }
    } catch {
      toast.error("网络错误");
    } finally {
      setSubmitting(false);
    }
  }

  const statusLabel = attendance ? (ATTENDANCE_STATUS[attendance.status]?.label || "未知") : "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>安排补课</DialogTitle>
          {attendance && schedule && (
            <div className="text-sm text-muted-foreground space-y-1">
              <p>学生：{attendance.student.name}（{statusLabel}）</p>
              <p>
                缺课排课：{new Date(schedule.scheduleDate).toLocaleDateString("zh-CN", { timeZone: "UTC" })}{" "}
                {schedule.startTime}-{schedule.endTime}
              </p>
            </div>
          )}
        </DialogHeader>

        <div className="space-y-4">
          <div>
            <Label className="text-sm font-medium">补课方式</Label>
            <RadioGroup value={type} onValueChange={(v) => setType(v as "1" | "2")} className="mt-2">
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="1" id="type-1" />
                <Label htmlFor="type-1" className="font-normal">插班补课（去本校区其他班的排课）</Label>
              </div>
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="2" id="type-2" />
                <Label htmlFor="type-2" className="font-normal">单独补课（自定义时间）</Label>
              </div>
            </RadioGroup>
          </div>

          {type === "1" ? (
            <div>
              <Label className="text-sm font-medium">选择目标排课</Label>
              <p className="mt-1 text-xs text-muted-foreground">已自动排除原班排课</p>
              {loadingSchedules ? (
                <p className="text-sm text-muted-foreground mt-1">加载中...</p>
              ) : availableSchedules.length === 0 ? (
                <p className="text-sm text-muted-foreground mt-1">
                  {futureSchedules.length === 0 ? "本校区暂无未来排课" : "本校区暂无可用排课（原班排课已排除）"}
                </p>
              ) : (
                <Select value={targetScheduleId} onValueChange={setTargetScheduleId}>
                  <SelectTrigger className="mt-1">
                    <SelectValue placeholder="选择排课" />
                  </SelectTrigger>
                  <SelectContent>
                    {availableSchedules.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {new Date(s.scheduleDate).toLocaleDateString("zh-CN", { timeZone: "UTC" })}{" "}
                        {s.startTime}-{s.endTime}
                        {s.class ? ` · ${s.class.name}` : ""}
                        {s.teacher ? ` (${s.teacher.nickname})` : ""}
                        {` · 扣${s.deduct}`}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <Label htmlFor="remedial-date" className="text-sm font-medium">补课日期</Label>
                <Input id="remedial-date" type="date" value={remedialDate}
                  onChange={(e) => setRemedialDate(e.target.value)} className="mt-1" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="remedial-start" className="text-sm font-medium">开始时间</Label>
                  <Input id="remedial-start" type="time" value={startTime}
                    onChange={(e) => setStartTime(e.target.value)} className="mt-1" />
                </div>
                <div>
                  <Label htmlFor="remedial-end" className="text-sm font-medium">结束时间</Label>
                  <Input id="remedial-end" type="time" value={endTime}
                    onChange={(e) => setEndTime(e.target.value)} className="mt-1" />
                </div>
              </div>
            </div>
          )}

          <div>
            <Label htmlFor="remedial-remark" className="text-sm font-medium">备注</Label>
            <Input id="remedial-remark" placeholder="选填" value={remark}
              onChange={(e) => setRemark(e.target.value)} className="mt-1" />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleSubmit} disabled={submitting}>
            {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            确认安排
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
