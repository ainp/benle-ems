"use client";

import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import { useRouter } from "next/navigation";

type Season = "spring" | "summer" | "autumn" | "winter";
const SEASON_LABELS: Record<Season, string> = { spring: "春", summer: "暑", autumn: "秋", winter: "寒" };

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  periodId: string;
  currentSeason: Season;
  currentSeasonYear: number;
  courseId: string | null;
  onDone: () => void;
}

interface ClassOption { id: string; no: string; name: string }

export function PeriodTransferDialog({ open, onOpenChange, periodId, currentSeason, currentSeasonYear, courseId, onDone }: Props) {
  const [toSeason, setToSeason] = useState<Season>(currentSeason);
  const [toSeasonYear, setToSeasonYear] = useState<string>(String(currentSeasonYear));
  const [toClassId, setToClassId] = useState<string>("none");
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [previewResult, setPreviewResult] = useState<{ kind: string; needsUpgradeOrder: boolean } | null>(null);
  const { mutate } = useMutation();
  const router = useRouter();

  useEffect(() => {
    if (!open) return;
    setToSeason(currentSeason);
    setToSeasonYear(String(currentSeasonYear));
    setToClassId("none"); setNote(""); setPreviewResult(null);
  }, [open, currentSeason, currentSeasonYear]);

  // 拉候选班级（按目标季节 + 学年 + courseId）
  useEffect(() => {
    if (!open || !courseId) return;
    const y = parseInt(toSeasonYear, 10);
    if (Number.isNaN(y)) return;
    const params = new URLSearchParams({
      courseId, season: toSeason, seasonYear: String(y), simple: "true",
    });
    fetch(`/api/classes?${params.toString()}`).then((r) => r.json()).then((j) => {
      if (j.success) setClasses(j.data ?? []);
    }).catch(() => setClasses([]));
  }, [open, courseId, toSeason, toSeasonYear]);

  // 预览转期类型（每次 toSeason 变化自动刷新）
  useEffect(() => {
    if (!open) return;
    const y = parseInt(toSeasonYear, 10);
    if (Number.isNaN(y)) return;
    if (toSeason === currentSeason && y === currentSeasonYear) {
      setPreviewResult(null);
      return;
    }
    fetch(`/api/order-item-periods/${periodId}/transfer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ toSeason, toSeasonYear: y, preview: true }),
    }).then((r) => r.json()).then((j) => {
      if (j.success) setPreviewResult(j.data);
    }).catch(() => setPreviewResult(null));
  }, [open, periodId, toSeason, toSeasonYear, currentSeason, currentSeasonYear]);

  async function handleSubmit() {
    const y = parseInt(toSeasonYear, 10);
    if (Number.isNaN(y)) { toast.error("学年格式错误"); return; }
    setSubmitting(true);
    try {
      const result = await mutate(`/api/order-item-periods/${periodId}/transfer`, "POST", {
        toSeason, toSeasonYear: y,
        toClassId: toClassId === "none" ? null : toClassId,
        note: note.trim() || undefined,
      });
      if (!result) { toast.error("转期失败"); return; }
      const r = result as { kind: string; status: string; transfer: { id: string } };
      if (r.status === "pending" && r.kind === "upgrade") {
        toast.info("升档转期需创建补差订单");
        onOpenChange(false);
        onDone();
        // 跳转到订单创建页，携带 transferId（创建订单时要选 kind=transfer_upgrade 的 SKU）
        router.push(`/orders/create?transferId=${r.transfer.id}`);
      } else {
        toast.success("转期已生效");
        onOpenChange(false);
        onDone();
      }
    } finally { setSubmitting(false); }
  }

  const kindLabel = previewResult
    ? { same: "同档互转（免费）", downgrade: "春秋→暑寒（免费）", upgrade: "暑寒→春秋（需补差订单）" }[previewResult.kind] ?? ""
    : "";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>转期 — 从 {currentSeasonYear}{SEASON_LABELS[currentSeason]}</DialogTitle></DialogHeader>
        <div className="space-y-3 py-2 text-sm">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs text-muted-foreground">目标季节</label>
              <Select value={toSeason} onValueChange={(v) => setToSeason(v as Season)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {(["spring", "summer", "autumn", "winter"] as Season[]).map((s) => (
                    <SelectItem key={s} value={s}>{SEASON_LABELS[s]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <label className="text-xs text-muted-foreground">目标学年</label>
              <Input type="number" value={toSeasonYear} onChange={(e) => setToSeasonYear(e.target.value)} />
            </div>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs text-muted-foreground">目标班级</label>
            <Select value={toClassId} onValueChange={setToClassId}>
              <SelectTrigger><SelectValue placeholder="暂不排班" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">暂不排班</SelectItem>
                {classes.length === 0 ? (
                  <div className="px-2 py-1.5 text-xs text-muted-foreground">该季节暂无匹配班级</div>
                ) : classes.map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.no} · {c.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs text-muted-foreground">备注</label>
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="如 家长申请" />
          </div>
          {kindLabel && (
            <div className={`rounded-md px-3 py-2 text-xs ${previewResult?.needsUpgradeOrder ? "bg-orange-50 text-orange-700" : "bg-muted"}`}>
              {kindLabel}
              {previewResult?.needsUpgradeOrder && (
                <div className="mt-1">提交后系统会跳转到「新建订单」页面，请选择「暑寒转春秋」类型的 SKU 补差。</div>
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleSubmit} disabled={submitting}>
            {submitting ? "提交中..." : (previewResult?.needsUpgradeOrder ? "创建补差订单" : "确认转期")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
