"use client";

import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";

interface ClassOption {
  id: string;
  no: string;
  name: string;
  season: string | null;
  seasonYear: number | null;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  periodId: string;
  courseId: string | null;
  season: string;
  seasonYear: number;
  currentClassId: string | null;
  onSaved: () => void;
}

export function PeriodClassPickerDialog({ open, onOpenChange, periodId, courseId, season, seasonYear, currentClassId, onSaved }: Props) {
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [value, setValue] = useState<string>(currentClassId ?? "none");
  const [loading, setLoading] = useState(false);
  const { mutate } = useMutation();

  useEffect(() => {
    if (!open || !courseId) return;
    const params = new URLSearchParams({
      courseId, season, seasonYear: String(seasonYear), simple: "true",
    });
    fetch(`/api/classes?${params.toString()}`)
      .then((r) => r.json())
      .then((j) => { if (j.success) setClasses(j.data ?? []); })
      .catch(() => setClasses([]));
  }, [open, courseId, season, seasonYear]);

  useEffect(() => { setValue(currentClassId ?? "none"); }, [currentClassId, open]);

  async function handleSave() {
    setLoading(true);
    const newClassId = value === "none" ? null : value;
    const result = await mutate(`/api/order-item-periods/${periodId}`, "PATCH", { classId: newClassId });
    setLoading(false);
    if (result) {
      toast.success("班级已更新");
      onOpenChange(false);
      onSaved();
    } else {
      toast.error("更新失败");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>选择班级（{seasonYear}{season === "spring" ? "春" : season === "summer" ? "暑" : season === "autumn" ? "秋" : "寒"}）</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-2">
          {!courseId ? (
            <p className="text-sm text-muted-foreground">订单项没有课程信息，无法排班</p>
          ) : (
            <>
              <label className="text-sm font-medium">班级</label>
              <Select value={value} onValueChange={setValue}>
                <SelectTrigger><SelectValue placeholder="请选择" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">暂不排班</SelectItem>
                  {classes.length === 0 ? (
                    <div className="px-2 py-1.5 text-xs text-muted-foreground">该季节暂无匹配班级</div>
                  ) : classes.map((c) => (
                    <SelectItem key={c.id} value={c.id}>{c.no} · {c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">仅列出该课程 + 相同学年/季节的班级</p>
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleSave} disabled={loading || !courseId}>{loading ? "保存中..." : "保存"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
