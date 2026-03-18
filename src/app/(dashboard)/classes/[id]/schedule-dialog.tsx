"use client";

// 新增排课弹窗组件

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";

interface ScheduleDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  scheduleDate: string;
  onScheduleDateChange: (date: string) => void;
  scheduleStartTime: string;
  onScheduleStartTimeChange: (time: string) => void;
  scheduleEndTime: string;
  onScheduleEndTimeChange: (time: string) => void;
  onSubmit: () => void;
}

export function ScheduleDialog({
  open,
  onOpenChange,
  scheduleDate,
  onScheduleDateChange,
  scheduleStartTime,
  onScheduleStartTimeChange,
  scheduleEndTime,
  onScheduleEndTimeChange,
  onSubmit,
}: ScheduleDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>新增排课</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-sm font-medium">上课日期 *</label>
            <Input type="date" value={scheduleDate}
              onChange={(e) => onScheduleDateChange(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">开始时间</label>
              <Input type="time" value={scheduleStartTime}
                onChange={(e) => onScheduleStartTimeChange(e.target.value)} />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">结束时间</label>
              <Input type="time" value={scheduleEndTime}
                onChange={(e) => onScheduleEndTimeChange(e.target.value)} />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={onSubmit}>创建</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
