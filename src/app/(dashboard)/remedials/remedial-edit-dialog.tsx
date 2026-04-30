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

interface RemedialData {
  id: string;
  remedialType: number;
  status: number;
  remedialDate: string | null;
  startTime: string | null;
  endTime: string | null;
  remark: string | null;
  student: { id: string; name: string };
  attendance: {
    id: string;
    schedule: {
      id: string;
      scheduleDate: string;
      startTime: string;
      endTime: string;
      class: { id: string; name: string };
    };
  } | null;
  schedule: {
    id: string;
    scheduleDate: string;
    startTime: string;
    endTime: string;
    class: { id: string; name: string };
  } | null;
}

interface ScheduleOption {
  id: string;
  scheduleDate: string;
  startTime: string;
  endTime: string;
  teacher: { nickname: string } | null;
}

interface RemedialEditDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  remedial: RemedialData | null;
  onSuccess: () => void;
}

export function RemedialEditDialog({ open, onOpenChange, remedial, onSuccess }: RemedialEditDialogProps) {
  const [type, setType] = useState<"1" | "2">("1");
  const [targetScheduleId, setTargetScheduleId] = useState("");
  const [remedialDate, setRemedialDate] = useState("");
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [remark, setRemark] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // 插班排课选项
  const [futureSchedules, setFutureSchedules] = useState<ScheduleOption[]>([]);
  const [loadingSchedules, setLoadingSchedules] = useState(false);

  // 回填表单数据
  useEffect(() => {
    if (!open || !remedial) return;
    setType(String(remedial.remedialType) as "1" | "2");
    setTargetScheduleId(remedial.schedule?.id || "");
    setRemedialDate(remedial.remedialDate ? remedial.remedialDate.slice(0, 10) : "");
    setStartTime(remedial.startTime || "");
    setEndTime(remedial.endTime || "");
    setRemark(remedial.remark || "");
  }, [open, remedial]);

  // 加载同班级未来排课
  useEffect(() => {
    if (!open || !remedial?.attendance?.schedule?.class?.id) return;
    const classId = remedial.attendance.schedule.class.id;
    setLoadingSchedules(true);
    const today = new Date().toISOString().slice(0, 10);
    fetch(`/api/schedules?classId=${classId}&status=0&startDate=${today}&page=1&pageSize=50`)
      .then((r) => r.json())
      .then((j) => { if (j.success) setFutureSchedules(j.data); })
      .finally(() => setLoadingSchedules(false));
  }, [open, remedial]);

  async function handleSubmit() {
    if (!remedial) return;

    const body: Record<string, unknown> = {
      _action: "update",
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
      const res = await fetch(`/api/remedials/${remedial.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await res.json();
      if (j.success) {
        toast.success("补课安排已更新");
        onOpenChange(false);
        onSuccess();
      } else {
        toast.error(j.error?.message || "更新失败");
      }
    } catch {
      toast.error("网络错误");
    } finally {
      setSubmitting(false);
    }
  }

  const studentName = remedial?.student?.name || "";
  const className = remedial?.attendance?.schedule?.class?.name || "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>编辑补课安排</DialogTitle>
          {remedial && (
            <div className="text-sm text-muted-foreground space-y-1">
              <p>学生：{studentName}</p>
              <p>班级：{className}</p>
            </div>
          )}
        </DialogHeader>

        <div className="space-y-4">
          <div>
            <Label className="text-sm font-medium">补课方式</Label>
            <RadioGroup value={type} onValueChange={(v) => setType(v as "1" | "2")} className="mt-2">
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="1" id="edit-type-1" />
                <Label htmlFor="edit-type-1" className="font-normal">插班补课（跟其他排课上课）</Label>
              </div>
              <div className="flex items-center space-x-2">
                <RadioGroupItem value="2" id="edit-type-2" />
                <Label htmlFor="edit-type-2" className="font-normal">单独补课（自定义时间）</Label>
              </div>
            </RadioGroup>
          </div>

          {type === "1" ? (
            <div>
              <Label className="text-sm font-medium">选择目标排课</Label>
              {loadingSchedules ? (
                <p className="text-sm text-muted-foreground mt-1">加载中...</p>
              ) : futureSchedules.length === 0 ? (
                <p className="text-sm text-muted-foreground mt-1">该班级暂无未来排课</p>
              ) : (
                <Select value={targetScheduleId} onValueChange={setTargetScheduleId}>
                  <SelectTrigger className="mt-1">
                    <SelectValue placeholder="选择排课" />
                  </SelectTrigger>
                  <SelectContent>
                    {futureSchedules.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {new Date(s.scheduleDate).toLocaleDateString("zh-CN", { timeZone: "UTC" })}{" "}
                        {s.startTime}-{s.endTime}
                        {s.teacher ? ` (${s.teacher.nickname})` : ""}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <Label htmlFor="edit-remedial-date" className="text-sm font-medium">补课日期</Label>
                <Input id="edit-remedial-date" type="date" value={remedialDate}
                  onChange={(e) => setRemedialDate(e.target.value)} className="mt-1" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="edit-remedial-start" className="text-sm font-medium">开始时间</Label>
                  <Input id="edit-remedial-start" type="time" value={startTime}
                    onChange={(e) => setStartTime(e.target.value)} className="mt-1" />
                </div>
                <div>
                  <Label htmlFor="edit-remedial-end" className="text-sm font-medium">结束时间</Label>
                  <Input id="edit-remedial-end" type="time" value={endTime}
                    onChange={(e) => setEndTime(e.target.value)} className="mt-1" />
                </div>
              </div>
            </div>
          )}

          <div>
            <Label htmlFor="edit-remedial-remark" className="text-sm font-medium">备注</Label>
            <Input id="edit-remedial-remark" placeholder="选填" value={remark}
              onChange={(e) => setRemark(e.target.value)} className="mt-1" />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleSubmit} disabled={submitting}>
            {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            保存修改
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
