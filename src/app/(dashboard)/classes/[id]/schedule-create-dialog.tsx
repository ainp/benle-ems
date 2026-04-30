"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import type { ClassDetail } from "./class-detail-types";

/** HH:mm 加减分钟数 */
function addMinutesToTime(time: string, minutes: number): string {
  const [h, m] = time.split(":").map(Number);
  const total = Math.max(0, Math.min(24 * 60 - 1, h * 60 + m + minutes));
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

interface ScheduleCreateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  cls: ClassDetail;
  classId: string;
  onCreated: () => void;
}

export function ScheduleCreateDialog({
  open, onOpenChange, cls, classId, onCreated,
}: ScheduleCreateDialogProps) {
  const durationMinutes = cls.deduct * 45;
  const [scheduleDate, setScheduleDate] = useState("");
  const [scheduleStartTime, setScheduleStartTime] = useState("09:00");
  const [scheduleEndTime, setScheduleEndTime] = useState(() => addMinutesToTime("09:00", durationMinutes));

  // 从班级数据中提取教师、教室、扣课时
  const mainTeacher = cls.teachers.find((t) => t.type === 1);
  const assistant = cls.teachers.find((t) => t.type === 2);

  function handleStartTimeChange(value: string) {
    setScheduleStartTime(value);
    if (value) setScheduleEndTime(addMinutesToTime(value, durationMinutes));
  }

  function handleEndTimeChange(value: string) {
    setScheduleEndTime(value);
    if (value) setScheduleStartTime(addMinutesToTime(value, -durationMinutes));
  }

  async function handleCreateSchedule() {
    if (!scheduleDate) { toast.error("请选择日期"); return; }
    const res = await fetch("/api/schedules", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        classId,
        campusId: cls.campus.id,
        scheduleDate,
        startTime: scheduleStartTime,
        endTime: scheduleEndTime,
        teacherId: mainTeacher?.user.id || undefined,
        assistantId: assistant?.user.id || undefined,
        classroomId: cls.classroom?.id || undefined,
        deduct: cls.deduct,
      }),
    });
    const j = await res.json();
    if (j.success) {
      toast.success("排课创建成功");
      // 假期警告
      const hWarnings = j.data?.holidayWarnings as string[] | undefined;
      if (hWarnings && hWarnings.length > 0) {
        toast.warning(`假期提醒：${hWarnings.join("；")}`, { duration: 8000 });
      }
      // 学生冲突警告
      const warnings = j.data?.studentWarnings as { message: string }[] | undefined;
      if (warnings && warnings.length > 0) {
        toast.warning(`学生时间冲突提醒：${warnings.map((w) => w.message).join("；")}`, { duration: 8000 });
      }
      onOpenChange(false);
      onCreated();
    } else {
      toast.error(j.error?.message || "排课失败，可能存在冲突");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>单次排课</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-sm font-medium">上课日期 *</label>
            <Input type="date" value={scheduleDate}
              onChange={(e) => setScheduleDate(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">上课时间</label>
              <Input type="time" value={scheduleStartTime}
                onChange={(e) => handleStartTimeChange(e.target.value)} />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">下课时间</label>
              <Input type="time" value={scheduleEndTime}
                onChange={(e) => handleEndTimeChange(e.target.value)} />
            </div>
          </div>
          {/* 班级信息提示 */}
          <div className="rounded-md bg-muted/50 p-3 text-sm space-y-1">
            <p>主讲: <strong>{mainTeacher?.user.nickname || "-"}</strong>
              {assistant && <> | 助教: <strong>{assistant.user.nickname}</strong></>}
            </p>
            <p>教室: <strong>{cls.classroom?.name || "-"}</strong> | 扣课时: <strong>{cls.deduct}</strong>节</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleCreateSchedule}>创建</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
