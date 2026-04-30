"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import type { ClassDetail } from "./class-detail-types";
import { DOW_NAMES } from "./class-detail-types";

/** HH:mm 加减分钟数 */
function addMinutesToTime(time: string, minutes: number): string {
  const [h, m] = time.split(":").map(Number);
  const total = Math.max(0, Math.min(24 * 60 - 1, h * 60 + m + minutes));
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

interface BatchScheduleDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  classId: string;
  campusId: string;
  cls: ClassDetail;
  onSuccess: () => void;
}

const WEEKDAY_OPTIONS = [1, 2, 3, 4, 5, 6, 7]; // 周一~周日

export function BatchScheduleDialog({
  open, onOpenChange, classId, campusId, cls, onSuccess,
}: BatchScheduleDialogProps) {
  const durationMinutes = cls.deduct * 45;
  // key=星期几(1-7), value=该天的 startTime
  const [daySchedules, setDaySchedules] = useState<Map<number, string>>(new Map());
  const [submitting, setSubmitting] = useState(false);

  function toggleDay(day: number) {
    setDaySchedules((prev) => {
      const next = new Map(prev);
      if (next.has(day)) next.delete(day);
      else next.set(day, "09:00");
      return next;
    });
  }

  function setDayStartTime(day: number, time: string) {
    setDaySchedules((prev) => new Map(prev).set(day, time));
  }

  const selectedCount = daySchedules.size;
  const totalSessions = cls.deduct > 0 ? Math.ceil(cls.totalPeriod / cls.deduct) : 0;
  const weeksNeeded = selectedCount > 0 ? Math.ceil(totalSessions / selectedCount) : 0;

  async function handleSubmit() {
    if (selectedCount === 0) {
      toast.error("请至少选择一个上课日");
      return;
    }
    // 校验每天时间都已填写
    for (const [day, st] of daySchedules) {
      if (!st) {
        toast.error(`请填写${DOW_NAMES[day]}的上课时间`);
        return;
      }
    }
    if (!cls.startTime) {
      toast.error("班级未设置开课日期，无法排课");
      return;
    }
    if (cls.totalPeriod <= 0) {
      toast.error("班级未设置总课时数");
      return;
    }

    // 构建 schedule 数组
    const schedule = [...daySchedules.entries()]
      .sort(([a], [b]) => a - b)
      .map(([weekday, startTime]) => ({
        weekday,
        startTime,
        endTime: addMinutesToTime(startTime, durationMinutes),
      }));

    setSubmitting(true);
    try {
      const res = await fetch("/api/schedules/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ classId, campusId, schedule }),
      });
      const json = await res.json();
      if (json.success) {
        const { created, skipped, studentWarnings, holidayWarnings, endDate } = json.data;
        toast.success(`批量排课完成: 成功 ${created} 条${skipped?.length > 0 ? `，跳过 ${skipped.length} 条` : ""}${endDate ? `，结课日期: ${endDate}` : ""}`);
        if (holidayWarnings && holidayWarnings.length > 0) {
          toast.warning(`假期提醒：${holidayWarnings.slice(0, 5).join("；")}${holidayWarnings.length > 5 ? `…等${holidayWarnings.length}条` : ""}`, { duration: 10000 });
        }
        if (studentWarnings && studentWarnings.length > 0) {
          toast.warning(`学生时间冲突提醒：${studentWarnings.slice(0, 5).join("；")}${studentWarnings.length > 5 ? `…等${studentWarnings.length}条` : ""}`, { duration: 10000 });
        }
        onOpenChange(false);
        onSuccess();
      } else {
        toast.error(json.error?.message || "批量排课失败");
      }
    } catch {
      toast.error("批量排课请求失败");
    } finally {
      setSubmitting(false);
    }
  }

  // 排序后的已选星期
  const sortedDays = [...daySchedules.entries()].sort(([a], [b]) => a - b);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>批量排课</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          {/* 每周上课日 */}
          <div className="space-y-2">
            <label className="text-sm font-medium">每周上课日 *</label>
            <div className="flex flex-wrap gap-3">
              {WEEKDAY_OPTIONS.map((day) => (
                <label key={day} className="flex items-center gap-1.5 cursor-pointer">
                  <Checkbox
                    checked={daySchedules.has(day)}
                    onCheckedChange={() => toggleDay(day)}
                  />
                  <span className="text-sm">{DOW_NAMES[day]}</span>
                </label>
              ))}
            </div>
          </div>

          {/* 每天独立时间配置 */}
          {sortedDays.length > 0 && (
            <div className="space-y-2">
              <label className="text-sm font-medium">上课时间 *</label>
              <div className="space-y-2">
                {sortedDays.map(([day, st]) => (
                  <div key={day} className="grid grid-cols-[4rem_1fr_1fr] gap-2 items-center">
                    <span className="text-sm font-medium">{DOW_NAMES[day]}</span>
                    <Input
                      type="time"
                      value={st}
                      onChange={(e) => setDayStartTime(day, e.target.value)}
                    />
                    <Input
                      type="time"
                      value={addMinutesToTime(st, durationMinutes)}
                      disabled
                      className="bg-muted"
                    />
                  </div>
                ))}
                <p className="text-xs text-muted-foreground">
                  每次课 {cls.deduct} 课时 × 45分钟 = {durationMinutes} 分钟，下课时间自动计算
                </p>
              </div>
            </div>
          )}

          {/* 排课信息 */}
          <div className="rounded-md bg-muted/50 p-3 text-sm space-y-1">
            <p>总课时: <strong>{cls.totalPeriod}</strong> 节 | 每次扣: <strong>{cls.deduct}</strong> 节 → 共 <strong>{totalSessions}</strong> 次课</p>
            <p>开课日期: <strong>{cls.startTime ? new Date(cls.startTime).toLocaleDateString("zh-CN", { timeZone: "UTC" }) : "未设置"}</strong></p>
            {selectedCount > 0 && (
              <p>每周 <strong>{selectedCount}</strong> 次（{sortedDays.map(([d]) => DOW_NAMES[d]).join("、")}），预计约 <strong>{weeksNeeded}</strong> 周完成</p>
            )}
          </div>

          <p className="text-xs text-muted-foreground">
            系统将从开课日期开始，按选定的星期排满所需课次，自动跳过假期和冲突。排课完成后自动回填结课日期。
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleSubmit} disabled={submitting}>
            {submitting ? "生成中..." : "开始排课"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
