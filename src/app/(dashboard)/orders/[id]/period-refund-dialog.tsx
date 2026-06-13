"use client";

/**
 * 按期退费弹窗（Phase 7：含拆期 + 谈判金额）
 *
 * 流程：
 * 1. 进入时调 GET /api/refunds/by-period 拉理论值 plan V2
 * 2. 展示每期：已消耗/剩余 + 退学费/教材小计
 * 3. 实际金额输入框（默认 = theoreticalTotal，可改）
 * 4. 差额规则与整单退一致：
 *    - actual === theoretical → 备注选填
 *    - actual !== theoretical → differenceReason ≥10 字必填
 *    - actual > theoretical → 危险确认 input "OVER" + 仅 super_admin/campus_admin
 * 5. partial 模式（任一期 consumedHours > 0）显示提示 banner：审批通过后原期将缩水 + 退原班
 */

import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { AlertTriangle, Loader2 } from "lucide-react";
import { formatMoney } from "@/lib/money";
import { toast } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import { SEASON_LABELS, type SeasonCode } from "@/lib/season";

interface PerPeriod {
  orderItemPeriodId: string;
  orderItemId: string;
  seqNo: number;
  season: string | null;
  seasonYear: number | null;
  periodHours: number;
  consumedHours: number;
  remainsHours: number;
  tuition: number;
  textbookPaid: number;
  textbookRevenueRecognized: boolean;
  theoreticalTuition: number;
  theoreticalTextbook: number;
  theoreticalSubtotal: number;
  classId: string | null;
  needsSplit: boolean;
}

interface PreviewData {
  orderItemId: string;
  perPeriod: PerPeriod[];
  theoreticalTotal: number;
  totalRemainsHours: number;
  mode: "full" | "partial";
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderItemId: string;
  seqNo: number;
  onDone: () => void;
}

export function PeriodRefundDialog({ open, onOpenChange, orderItemId, seqNo, onDone }: Props) {
  const { roles, isSuperAdmin } = useAuth();
  const isHighPriv = isSuperAdmin || roles.includes("campus_admin");

  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actualAmount, setActualAmount] = useState<string>("");
  const [differenceReason, setDifferenceReason] = useState("");
  const [comment, setComment] = useState("");
  const [confirmText, setConfirmText] = useState("");

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setPreview(null);
    setError(null);
    setActualAmount("");
    setDifferenceReason("");
    setComment("");
    setConfirmText("");
    const params = new URLSearchParams({ orderItemId, seqNos: String(seqNo) });
    fetch(`/api/refunds/by-period?${params.toString()}`)
      .then((r) => r.json())
      .then((j) => {
        if (j.success) {
          const data: PreviewData = j.data;
          setPreview(data);
          setActualAmount((data.theoreticalTotal / 100).toFixed(2));
        } else {
          setError(j.error?.message ?? "预览失败");
        }
      })
      .catch(() => setError("网络错误"))
      .finally(() => setLoading(false));
  }, [open, orderItemId, seqNo]);

  const actualAmountFen = (() => {
    const n = Number(actualAmount);
    if (!Number.isFinite(n) || n < 0) return -1;
    return Math.round(n * 100);
  })();

  const theoreticalTotal = preview?.theoreticalTotal ?? 0;
  const diff = actualAmountFen >= 0 ? actualAmountFen - theoreticalTotal : 0;
  const isOver = diff > 0;
  const requiresReason = diff !== 0;
  const requiresOverConfirm = isOver;
  const isPartial = preview?.mode === "partial";

  const formValid = (() => {
    if (actualAmountFen < 0) return false;
    if (requiresReason && differenceReason.trim().length < 10) return false;
    if (requiresOverConfirm) {
      if (!isHighPriv) return false;
      if (confirmText !== "OVER") return false;
    }
    return true;
  })();

  async function onSubmit() {
    if (!formValid || !preview) return;
    setSubmitting(true);
    try {
      const res = await fetch("/api/refunds/by-period", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderItemId,
          seqNos: [seqNo],
          actualAmount: actualAmountFen,
          differenceReason: differenceReason.trim() || undefined,
          comment: comment.trim() || undefined,
          confirmText: requiresOverConfirm ? confirmText : undefined,
        }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success(isPartial ? "已提交拆期退费申请，等待财务审批" : "已提交退费申请，等待财务审批");
        onOpenChange(false);
        onDone();
      } else {
        toast.error(json.error?.message ?? "提交失败");
      }
    } catch {
      toast.error("提交失败，请重试");
    } finally {
      setSubmitting(false);
    }
  }

  const hasClassToDetach = preview?.perPeriod.some((p) => p.classId !== null) ?? false;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {isPartial ? "拆期退费（按未消耗折算）" : "按期退费"} — 第 {seqNo} 期
          </DialogTitle>
          <DialogDescription>
            理论值由系统按 (未消耗/总课时) 折算学费 + 教材未确认收入则全退。实际退款金额可与家长协商后填写差额。
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="py-8 text-center text-muted-foreground">
            <Loader2 className="mx-auto h-5 w-5 animate-spin" />
            <p className="mt-2 text-sm">加载理论值...</p>
          </div>
        ) : error ? (
          <p className="py-4 text-destructive text-sm">{error}</p>
        ) : preview ? (
          <div className="space-y-4">
            {/* 提示 banner */}
            {isPartial && (
              <div className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
                ⚠️ 该期已消耗课时，将走<strong>拆期模式</strong>退费：
                <ul className="list-disc list-inside mt-1 space-y-0.5 text-xs">
                  <li>原期 periodHours 缩水到已消耗部分（剩余视为已退）</li>
                  <li>教材已确认收入的不退</li>
                  {hasClassToDetach && <li>学生将<strong>自动退出该期已加入的班级</strong>（如该班无该学生其他订单期则 status 1→2）</li>}
                </ul>
              </div>
            )}

            {/* 每期明细表 */}
            <div className="rounded-md border overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-xs">
                  <tr>
                    <th className="px-3 py-2 text-left">期</th>
                    <th className="px-3 py-2 text-left">课时</th>
                    <th className="px-3 py-2 text-right">退学费</th>
                    <th className="px-3 py-2 text-right">退教材</th>
                    <th className="px-3 py-2 text-right">小计</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.perPeriod.map((p) => (
                    <tr key={p.orderItemPeriodId} className="border-t">
                      <td className="px-3 py-2">
                        #{p.seqNo}
                        {p.season && (
                          <span className="ml-1 text-muted-foreground">
                            {p.seasonYear ?? ""}{SEASON_LABELS[p.season as SeasonCode] ?? p.season}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-xs">
                        {p.consumedHours > 0 ? (
                          <span>已消耗 {p.consumedHours}/{p.periodHours} · 剩余 <span className="font-semibold">{p.remainsHours}</span></span>
                        ) : (
                          <span className="text-info-foreground">未消耗 0/{p.periodHours}</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">¥{formatMoney(p.theoreticalTuition)}</td>
                      <td className="px-3 py-2 text-right">
                        {p.textbookRevenueRecognized ? (
                          <span className="text-muted-foreground text-xs">已确认 不退</span>
                        ) : p.textbookPaid > 0 ? (
                          <span>¥{formatMoney(p.theoreticalTextbook)}</span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-medium">¥{formatMoney(p.theoreticalSubtotal)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-muted/30 border-t font-medium">
                  <tr>
                    <td className="px-3 py-2" colSpan={4}>理论退款合计</td>
                    <td className="px-3 py-2 text-right">¥{formatMoney(preview.theoreticalTotal)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* 实际金额（谈判） */}
            <div className="space-y-2">
              <Label className="text-sm">
                实际退款金额（元）<span className="text-destructive">*</span>
              </Label>
              <div className="flex gap-2 items-center flex-wrap">
                <Input
                  type="number"
                  min="0"
                  step="0.01"
                  value={actualAmount}
                  onChange={(e) => setActualAmount(e.target.value)}
                  className="max-w-xs"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setActualAmount((preview.theoreticalTotal / 100).toFixed(2))}
                >
                  使用理论值 ¥{formatMoney(preview.theoreticalTotal)}
                </Button>
                {actualAmountFen >= 0 && diff !== 0 && (
                  <Badge variant={isOver ? "destructive" : "secondary"} className="text-xs">
                    {isOver ? "多退" : "少退"} ¥{formatMoney(Math.abs(diff))}
                  </Badge>
                )}
              </div>
            </div>

            {/* 差额说明 */}
            {requiresReason && (
              <div className="space-y-1">
                <Label className="text-sm">
                  差额说明 <span className="text-destructive">*</span>
                  <span className="ml-2 text-xs text-muted-foreground">
                    与理论值不一致时必填，至少 10 字
                  </span>
                </Label>
                <Textarea
                  rows={2}
                  placeholder={isOver
                    ? "如：客户投诉补偿额外退 ¥xxx，领导审批同意"
                    : "如：客户同意承担违约金 ¥xxx，故实退减少"}
                  value={differenceReason}
                  onChange={(e) => setDifferenceReason(e.target.value)}
                />
              </div>
            )}

            {/* 多退危险确认 */}
            {requiresOverConfirm && (
              <div className="rounded-md border border-destructive bg-destructive/5 p-3 space-y-2">
                <div className="flex items-start gap-2 text-sm text-destructive">
                  <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                  <div>
                    <p className="font-medium">多退确认（实际 &gt; 理论 ¥{formatMoney(diff)}）</p>
                    {!isHighPriv && (
                      <p className="text-xs mt-1">仅超管 / 校区管理员可提交此类退款。当前账号无权限。</p>
                    )}
                  </div>
                </div>
                {isHighPriv && (
                  <div className="space-y-1">
                    <Label className="text-xs">
                      输入 <code className="font-mono bg-muted px-1 rounded">OVER</code> 确认
                    </Label>
                    <Input
                      placeholder="OVER"
                      value={confirmText}
                      onChange={(e) => setConfirmText(e.target.value)}
                      autoComplete="off"
                    />
                  </div>
                )}
              </div>
            )}

            {/* 备注 */}
            <div className="space-y-1">
              <Label className="text-sm">
                备注 <span className="text-xs text-muted-foreground">（选填）</span>
              </Label>
              <Textarea
                rows={2}
                placeholder="补充说明..."
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
            </div>
          </div>
        ) : null}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
            取消
          </Button>
          <Button
            onClick={onSubmit}
            disabled={!formValid || submitting || loading}
            variant="destructive"
          >
            {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            提交退费申请
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
