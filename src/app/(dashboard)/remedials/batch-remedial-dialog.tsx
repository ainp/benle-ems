"use client";

import { useEffect, useState } from "react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Loader2, AlertTriangle } from "lucide-react";
import { toast } from "sonner";

export interface PendingItem {
  id: string; // attendanceId
  studentId: string;
  studentName: string;
  classId: string;
  className: string;
  remainPeriods: number;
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
  items: PendingItem[];
  onSuccess: () => void;
}

export function BatchRemedialDialog({ open, onOpenChange, campusId, items, onSuccess }: Props) {
  const [scheduleId, setScheduleId] = useState("");
  const [schedules, setSchedules] = useState<ScheduleOption[]>([]);
  const [loadingSchedules, setLoadingSchedules] = useState(false);
  const [remark, setRemark] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) {
      setScheduleId("");
      setRemark("");
      return;
    }
    if (!campusId) return;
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
  }, [open, campusId]);

  const excludedClassIds = new Set(items.map((i) => i.classId).filter(Boolean));
  const availableSchedules = schedules.filter(
    (s) => !s.class?.id || !excludedClassIds.has(s.class.id),
  );
  const target = availableSchedules.find((s) => s.id === scheduleId);
  // 粗略提示：剩余课时为 0 的学生肯定不够
  const insufficient = target
    ? items.filter((i) => i.remainPeriods <= 0)
    : [];

  async function handleSubmit() {
    if (!scheduleId) { toast.error("请选择目标插班排课"); return; }
    setSubmitting(true);
    try {
      const res = await fetch("/api/remedials/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          attendanceIds: items.map((i) => i.id),
          scheduleId,
          remark: remark || undefined,
        }),
      });
      const j = await res.json();
      if (j.success) {
        toast.success(`已为 ${items.length} 位学生安排插班补课`);
        onOpenChange(false);
        onSuccess();
      } else {
        toast.error(j.error?.message || "批量安排失败");
      }
    } catch {
      toast.error("网络错误");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>批量安排插班补课</DialogTitle>
          <DialogDescription>
            将选中的 {items.length} 位学生统一安排到同一节插班排课
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div>
            <Label className="text-sm font-medium">已选学生</Label>
            <div className="mt-2 max-h-28 overflow-y-auto rounded-md border p-2 flex flex-wrap gap-1.5">
              {items.map((i) => (
                <Badge key={i.id} variant="secondary" className="text-xs">
                  {i.studentName}
                  <span className="ml-1 text-muted-foreground">({i.className})</span>
                </Badge>
              ))}
            </div>
          </div>

          <div>
            <Label className="text-sm font-medium">目标插班排课（本校区未开始）</Label>
            <p className="mt-1 text-xs text-muted-foreground">已自动排除被选学生原班的排课</p>
            {loadingSchedules ? (
              <p className="text-sm text-muted-foreground mt-1">加载中...</p>
            ) : availableSchedules.length === 0 ? (
              <p className="text-sm text-muted-foreground mt-1">
                {schedules.length === 0 ? "本校区暂无可用的未来排课" : "本校区暂无可用排课（原班排课已排除）"}
              </p>
            ) : (
              <Select value={scheduleId} onValueChange={setScheduleId}>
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

          {target && insufficient.length > 0 && (
            <div className="rounded-md border border-destructive/50 bg-destructive/5 p-3">
              <div className="flex items-start gap-2 text-destructive">
                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                <div className="text-xs space-y-1">
                  <p className="font-medium">以下学生剩余课时为 0</p>
                  {insufficient.map((i) => (
                    <p key={i.id}>· {i.studentName}（剩 {i.remainPeriods}）</p>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div>
            <Label htmlFor="batch-remark" className="text-sm font-medium">备注</Label>
            <Input id="batch-remark" placeholder="选填" value={remark}
              onChange={(e) => setRemark(e.target.value)} className="mt-1" />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleSubmit} disabled={submitting || !scheduleId || insufficient.length > 0}>
            {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            确认安排 ({items.length} 人)
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
