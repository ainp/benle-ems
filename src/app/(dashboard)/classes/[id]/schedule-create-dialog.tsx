"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import type { ClassDetail } from "./class-detail-types";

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
  const { mutate } = useMutation();
  const [scheduleDate, setScheduleDate] = useState("");
  const [scheduleStartTime, setScheduleStartTime] = useState("09:00");
  const [scheduleEndTime, setScheduleEndTime] = useState("10:30");

  async function handleCreateSchedule() {
    if (!scheduleDate) { toast.error("请选择日期"); return; }
    const result = await mutate("/api/schedules", "POST", {
      classId,
      campusId: cls.campus.id,
      scheduleDate,
      startTime: scheduleStartTime,
      endTime: scheduleEndTime,
      deduct: cls.deduct,
    });
    if (result) {
      toast.success("排课创建成功");
      onOpenChange(false);
      onCreated();
    } else {
      toast.error("排课失败，可能存在冲突");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>新增排课</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-sm font-medium">上课日期 *</label>
            <Input type="date" value={scheduleDate}
              onChange={(e) => setScheduleDate(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">开始时间</label>
              <Input type="time" value={scheduleStartTime}
                onChange={(e) => setScheduleStartTime(e.target.value)} />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">结束时间</label>
              <Input type="time" value={scheduleEndTime}
                onChange={(e) => setScheduleEndTime(e.target.value)} />
            </div>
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
