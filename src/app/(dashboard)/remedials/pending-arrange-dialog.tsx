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

interface PendingRow {
  id: string;
  studentId: string;
  student: { id: string; name: string };
  schedule: {
    id: string;
    scheduleDate: string;
    deduct: number;
    class: { id: string; name: string };
  };
  origDeduct: number;
  sumRemedied: number;
}

interface ScheduleOption {
  id: string;
  scheduleDate: string;
  startTime: string;
  endTime: string;
  deduct: number;
  class: { id: string; name: string } | null;
  teacher: { nickname: string } | null;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  campusId: string;
  row: PendingRow | null;
  onSuccess: () => void;
}

export function PendingArrangeDialog({ open, onOpenChange, campusId, row, onSuccess }: Props) {
  const [type, setType] = useState<"1" | "2">("1");
  const [targetScheduleId, setTargetScheduleId] = useState("");
  const [remedialDate, setRemedialDate] = useState("");
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [remark, setRemark] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [schedules, setSchedules] = useState<ScheduleOption[]>([]);
  const [loadingSchedules, setLoadingSchedules] = useState(false);

  useEffect(() => {
    if (!open) {
      setType("1");
      setTargetScheduleId("");
      setRemedialDate("");
      setStartTime("");
      setEndTime("");
      setRemark("");
      return;
    }
    if (!row || !campusId) return;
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
      .then((j) => { if (j.success) setSchedules(j.data || []); })
      .finally(() => setLoadingSchedules(false));
  }, [open, row, campusId]);

  const ownClassId = row?.schedule.class.id;
  const availableSchedules = schedules.filter(
    (s) => !s.class?.id || s.class.id !== ownClassId,
  );

  async function handleSubmit() {
    if (!row) return;
    const body: Record<string, unknown> = {
      attendanceId: row.id,
      studentId: row.studentId,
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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>安排补课{row ? `（待补 ${row.origDeduct - row.sumRemedied} 课时）` : ""}</DialogTitle>
          {row && (
            <div className="text-sm text-muted-foreground space-y-1">
              <p>学生：{row.student.name}</p>
              <p>班级：{row.schedule.class.name}</p>
              {row.sumRemedied > 0 && (
                <p className="text-amber-600">已补 {row.sumRemedied}/{row.origDeduct} 课时</p>
              )}
            </div>
          )}
        </DialogHeader>

        <div className="space-y-4">
          <div>
            <Label className="text-sm font-medium">补课方式</Label>
            <RadioGroup value={type} onValueChange={(v) => setType(v as "1" | "2")} className="mt-2">
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="1" id="pa-type-1" />
                <Label htmlFor="pa-type-1" className="font-normal">插班补课（去本校区其他班的排课）</Label>
              </div>
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="2" id="pa-type-2" />
                <Label htmlFor="pa-type-2" className="font-normal">单独补课（自定义时间）</Label>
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
                  {schedules.length === 0 ? "本校区暂无未来排课" : "本校区暂无可用排课（原班排课已排除）"}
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
                <Label htmlFor="pa-date" className="text-sm font-medium">补课日期</Label>
                <Input id="pa-date" type="date" value={remedialDate}
                  onChange={(e) => setRemedialDate(e.target.value)} className="mt-1" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="pa-start" className="text-sm font-medium">开始时间</Label>
                  <Input id="pa-start" type="time" value={startTime}
                    onChange={(e) => setStartTime(e.target.value)} className="mt-1" />
                </div>
                <div>
                  <Label htmlFor="pa-end" className="text-sm font-medium">结束时间</Label>
                  <Input id="pa-end" type="time" value={endTime}
                    onChange={(e) => setEndTime(e.target.value)} className="mt-1" />
                </div>
              </div>
            </div>
          )}

          <div>
            <Label htmlFor="pa-remark" className="text-sm font-medium">备注</Label>
            <Input id="pa-remark" placeholder="选填" value={remark}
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
