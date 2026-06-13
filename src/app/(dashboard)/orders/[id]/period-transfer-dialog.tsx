"use client";

import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useMutation } from "@/hooks/use-fetch";
import { formatMoney } from "@/lib/money";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { SEASON_LABELS, type SeasonCode as Season } from "@/lib/season";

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

interface PreviewResp {
  kind: "same" | "downgrade" | "upgrade";
  splitMode: "whole" | "partial";
  priceDeltaCents: number;
  tuitionDeltaCents: number;
  textbookDeltaCents: number;
  needsUpgradeOrder: boolean;
  needsDowngradeRefund: boolean;
  period: {
    id: string;
    classId: string | null;
    tuition: number;
    periodHours: number;
    consumedHours?: number;
  };
  partial: null | {
    consumedHours: number;
    remainsHours: number;
    keptTuition: number;
    transferredTuition: number;
    newPeriodTuition: number;
    newPeriodHours: number;
    settlementKind: "same" | "upgrade" | "downgrade";
  };
}

export function PeriodTransferDialog({ open, onOpenChange, periodId, currentSeason, currentSeasonYear, courseId, onDone }: Props) {
  const [toSeason, setToSeason] = useState<Season>(currentSeason);
  const [toSeasonYear, setToSeasonYear] = useState<string>(String(currentSeasonYear));
  const [toClassId, setToClassId] = useState<string>("none");
  const [classes, setClasses] = useState<ClassOption[]>([]);
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [preview, setPreview] = useState<PreviewResp | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [confirmStep, setConfirmStep] = useState(false);
  const { mutate } = useMutation();
  const router = useRouter();

  useEffect(() => {
    if (!open) return;
    setToSeason(currentSeason);
    setToSeasonYear(String(currentSeasonYear));
    setToClassId("none"); setNote(""); setPreview(null);
    setPreviewError(null); setConfirmStep(false);
  }, [open, currentSeason, currentSeasonYear]);

  // 拉候选班级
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

  // preview：差价 + kind
  useEffect(() => {
    if (!open) return;
    const y = parseInt(toSeasonYear, 10);
    if (Number.isNaN(y)) return;
    if (toSeason === currentSeason && y === currentSeasonYear) {
      setPreview(null); setPreviewError(null);
      return;
    }
    fetch(`/api/order-item-periods/${periodId}/transfer`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ toSeason, toSeasonYear: y, preview: true }),
    }).then((r) => r.json()).then((j) => {
      if (j.success) { setPreview(j.data); setPreviewError(null); }
      else { setPreview(null); setPreviewError(j.error?.message ?? "预览失败"); }
    }).catch(() => setPreview(null));
  }, [open, periodId, toSeason, toSeasonYear, currentSeason, currentSeasonYear]);

  async function performSubmit() {
    const y = parseInt(toSeasonYear, 10);
    if (Number.isNaN(y)) { toast.error("学年格式错误"); return; }
    setSubmitting(true);
    try {
      const result = await mutate(`/api/order-item-periods/${periodId}/transfer`, "POST", {
        toSeason, toSeasonYear: y,
        toClassId: toClassId === "none" ? null : toClassId,
        note: note.trim() || undefined,
      });
      if (!result) return;
      const r = result as { kind: string; splitMode?: string; status: string; transfer: { id: string }; priceDeltaCents?: number; upgradeOrder?: { id: string; no: string } };
      const prefix = r.splitMode === "partial" ? "拆期" : "";
      const settlementKind = preview?.partial?.settlementKind ?? r.kind;
      if (r.status === "pending" && settlementKind === "upgrade" && r.upgradeOrder) {
        toast.success(`${prefix}补差订单 ${r.upgradeOrder.no} 已创建，¥${((r.priceDeltaCents ?? 0) / 100).toFixed(2)}`);
        onOpenChange(false);
        onDone();
        router.push(`/orders/${r.upgradeOrder.id}?pay=1`);
      } else if (r.status === "pending" && settlementKind === "downgrade") {
        toast.success(`${prefix}降档退差 ${formatMoney(r.priceDeltaCents ? -r.priceDeltaCents : 0)} 已提交财务审批`);
        onOpenChange(false);
        onDone();
      } else {
        toast.success(`${prefix}转期已生效`);
        onOpenChange(false);
        onDone();
      }
    } finally { setSubmitting(false); }
  }

  function handleSubmit() {
    if (!preview) { toast.error("请等待预览加载"); return; }
    // 已选班 + 未消课 → 弹二次确认
    if (preview.period.classId && !confirmStep) {
      setConfirmStep(true);
      return;
    }
    performSubmit();
  }

  const isPartial = preview?.splitMode === "partial";
  // partial 模式按 settlementKind 决定颜色（与档位 kind 解耦：partial 下同档也会需要补差）
  const effectiveKind = isPartial && preview?.partial ? preview.partial.settlementKind : preview?.kind ?? "same";
  const kindBadge = preview ? (isPartial ? {
    same: { text: "拆期转期（差价 0，立即生效）", color: "bg-muted text-foreground" },
    upgrade: { text: "拆期转期（需补差）", color: "bg-warning text-warning-foreground" },
    downgrade: { text: "拆期转期（退差价）", color: "bg-info text-info-foreground" },
  }[effectiveKind] : {
    same: { text: "同档互转（免费）", color: "bg-muted text-foreground" },
    upgrade: { text: "升档（需补差）", color: "bg-warning text-warning-foreground" },
    downgrade: { text: "降档（退差价）", color: "bg-info text-info-foreground" },
  }[preview.kind]) : null;

  const periodHours = preview?.period.periodHours ?? 0;
  const fromTuitionCents = preview?.period.tuition ?? 0;
  const tuitionDelta = preview?.tuitionDeltaCents ?? 0;
  const textbookDelta = preview?.textbookDeltaCents ?? 0;
  const toTuitionCents = fromTuitionCents + tuitionDelta;
  const fromUnitCents = periodHours > 0 ? Math.round(fromTuitionCents / periodHours) : 0;
  const toUnitCents = periodHours > 0 ? Math.round(toTuitionCents / periodHours) : 0;
  const unitDeltaCents = toUnitCents - fromUnitCents;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            转期 — 从 {currentSeasonYear}{SEASON_LABELS[currentSeason]}
          </DialogTitle>
        </DialogHeader>
        {!confirmStep ? (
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
            {previewError && (
              <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{previewError}</div>
            )}
            {preview && kindBadge && (
              <div className={`rounded-md px-3 py-2 text-xs ${kindBadge.color} space-y-1.5`}>
                <div className="font-medium">{kindBadge.text}</div>

                {/* whole 模式（v2.0~v2.3 旧路径）：按整期单价差展示 */}
                {!isPartial && preview.kind !== "same" && (
                  <div className="space-y-1 text-[11px] opacity-90">
                    <div className="opacity-70">📐 学费差价计算（订单实付派）</div>
                    <div className="font-mono">
                      原期单价 = {formatMoney(fromTuitionCents)} ÷ {periodHours} 节 = <span className="font-medium">{formatMoney(fromUnitCents)} / 节</span>
                    </div>
                    <div className="font-mono">
                      新期单价 = {formatMoney(toTuitionCents)} ÷ {periodHours} 节 = <span className="font-medium">{formatMoney(toUnitCents)} / 节</span>
                    </div>
                    <div className="font-mono">
                      单价差 = {formatMoney(toUnitCents)} − {formatMoney(fromUnitCents)} = <span className="font-medium">{unitDeltaCents >= 0 ? "+" : ""}{formatMoney(unitDeltaCents)} / 节</span>
                    </div>
                    <div className="font-mono">
                      学费差价 = {formatMoney(unitDeltaCents)} × {periodHours} 节 = <span className="font-medium">{tuitionDelta >= 0 ? "+" : ""}{formatMoney(tuitionDelta)}</span>
                    </div>
                    {textbookDelta !== 0 && (
                      <div className="font-mono pt-1">
                        📚 教材差价 = <span className="font-medium">{textbookDelta >= 0 ? "+" : ""}{formatMoney(textbookDelta)}</span>
                      </div>
                    )}
                  </div>
                )}

                {/* partial 模式（Phase 7 拆期）：三栏对照 */}
                {isPartial && preview.partial && (
                  <div className="space-y-1.5 text-[11px] opacity-90">
                    <div className="opacity-70">✂️ 拆期补满（原期已消耗 {preview.partial.consumedHours} 节，剩余 {preview.partial.remainsHours} 节）</div>
                    <div className="grid grid-cols-3 gap-2 mt-1 bg-background/50 rounded p-2 border border-current/10">
                      <div>
                        <div className="opacity-60 text-[10px]">原期保留</div>
                        <div className="font-mono">{preview.partial.consumedHours} 节</div>
                        <div className="font-mono">学费 {formatMoney(preview.partial.keptTuition)}</div>
                      </div>
                      <div>
                        <div className="opacity-60 text-[10px]">新期补满</div>
                        <div className="font-mono">{preview.partial.newPeriodHours} 节</div>
                        <div className="font-mono">学费 {formatMoney(preview.partial.newPeriodTuition)}</div>
                      </div>
                      <div>
                        <div className="opacity-60 text-[10px]">迁移 + 补差</div>
                        <div className="font-mono">迁移 {formatMoney(preview.partial.transferredTuition)}</div>
                        <div className="font-mono">补差 <span className="font-medium">{tuitionDelta >= 0 ? "+" : ""}{formatMoney(tuitionDelta)}</span></div>
                      </div>
                    </div>
                    <div className="text-[10px] opacity-70 mt-1">教材：原教材留原期（已确认收入），新期同教材沿用 ¥0</div>
                  </div>
                )}

                {/* 总差价 */}
                {effectiveKind !== "same" && (
                  <div className="font-medium pt-1.5 mt-1 border-t border-current/20">
                    {preview.priceDeltaCents > 0
                      ? `共需补差：${formatMoney(preview.priceDeltaCents)}`
                      : `共可退差：${formatMoney(-preview.priceDeltaCents)}`}
                  </div>
                )}

                {preview.needsUpgradeOrder && (
                  <div className="text-[11px] mt-1">提交后自动创建金额锁定的补差订单，跳转订单详情并自动弹出支付方式</div>
                )}
                {preview.needsDowngradeRefund && (
                  <div className="text-[11px] mt-1">提交后生成退款单，需财务审批通过后才会到账并改期</div>
                )}
                {isPartial && preview.period.classId && (
                  <div className="text-[10px] mt-1 opacity-80">⚠️ 学生将自动退出原班级（class status 1→2）</div>
                )}
                {!isPartial && textbookDelta === 0 && preview.kind !== "same" && (
                  <div className="text-[10px] opacity-70 mt-1">提示：教材费沿用，未变动</div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3 py-2 text-sm">
            <div className="rounded-md bg-amber-50 px-4 py-3 text-amber-800 text-sm">
              <div className="font-medium mb-1">⚠️ 该期已选班，二次确认</div>
              <div className="text-xs">
                {isPartial
                  ? "拆期转期后原期 classId 将置 null + 学生自动退出原班（保留已上课记录），新建的「补满期」未排班，需在订单详情页再次选班。"
                  : "转期后将自动退出原班，需要重新选择新季节的班级（提交后可在订单详情页继续选班）。"}
              </div>
            </div>
            {preview && effectiveKind !== "same" && (
              <div className="rounded-md bg-muted px-3 py-2 text-xs">
                <div>{effectiveKind === "upgrade" ? "补差金额" : "退差金额"}：
                  <span className="font-medium ml-1">
                    {formatMoney(Math.abs(preview.priceDeltaCents))}
                  </span>
                </div>
              </div>
            )}
          </div>
        )}
        <DialogFooter>
          {confirmStep ? (
            <>
              <Button variant="outline" onClick={() => setConfirmStep(false)}>返回修改</Button>
              <Button onClick={performSubmit} disabled={submitting}>
                {submitting ? "提交中..." : "确认转期"}
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
              <Button onClick={handleSubmit} disabled={submitting || !preview || !!previewError}>
                {submitting
                  ? "提交中..."
                  : preview?.needsUpgradeOrder
                    ? "下一步：补差订单"
                    : preview?.needsDowngradeRefund
                      ? "提交退差审批"
                      : "确认转期"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
