"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import type { ScheduleRow } from "./class-detail-types";

interface ScheduleEditDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  schedule: ScheduleRow | null;
  onSuccess: () => void;
}

export function ScheduleEditDialog({
  open, onOpenChange, schedule, onSuccess,
}: ScheduleEditDialogProps) {
  const [scheduleDate, setScheduleDate] = useState("");
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open && schedule) {
      // Prisma @db.Date 返回 UTC 午夜，用 UTC 提取日期字符串
      setScheduleDate(new Date(schedule.scheduleDate).toISOString().split("T")[0]);
      setStartTime(schedule.startTime);
      setEndTime(schedule.endTime);
    }
  }, [open, schedule]);

  async function handleSave() {
    if (!schedule) return;
    if (!scheduleDate) { toast.error("请选择日期"); return; }
    if (!startTime || !endTime) { toast.error("请填写时间"); return; }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/schedules/${schedule.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ _action: "edit", scheduleDate, startTime, endTime }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success("排课修改成功");
        // 假期警告
        const hWarnings = json.data?.holidayWarnings as string[] | undefined;
        if (hWarnings && hWarnings.length > 0) {
          toast.warning(`假期提醒：${hWarnings.join("；")}`, { duration: 8000 });
        }
        // 学生冲突警告
        const sWarnings = json.data?.studentWarnings as { message: string }[] | undefined;
        if (sWarnings && sWarnings.length > 0) {
          toast.warning(`学生时间冲突提醒：${sWarnings.map((w) => w.message).join("；")}`, { duration: 8000 });
        }
        onOpenChange(false);
        onSuccess();
      } else {
        toast.error(json.error?.message || "修改失败");
      }
    } catch {
      toast.error("修改请求失败");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>编辑排课</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-sm font-medium">上课日期 *</label>
            <Input type="date" value={scheduleDate}
              onChange={(e) => setScheduleDate(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">开始时间 *</label>
              <Input type="time" value={startTime}
                onChange={(e) => setStartTime(e.target.value)} />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">结束时间 *</label>
              <Input type="time" value={endTime}
                onChange={(e) => setEndTime(e.target.value)} />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleSave} disabled={submitting}>
            {submitting ? "保存中..." : "保存"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
