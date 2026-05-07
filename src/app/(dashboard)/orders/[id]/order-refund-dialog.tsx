"use client";

/**
 * 整单退费弹窗（多期 SKU）
 *
 * 流程：
 * 1. 进入弹窗时调 GET /api/refunds/order/preview 拉理论值
 * 2. 表格展示每期：剩余/退学费/教材
 * 3. 实际金额输入框（默认 = theoreticalTotal，可改）
 * 4. 差额规则：
 *    - actual === theoretical → 备注选填
 *    - actual !== theoretical → differenceReason ≥10 字必填
 *    - actual > theoretical → 危险确认 input "OVER" + 仅 super_admin/campus_admin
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

interface PerPeriod {
  orderItemPeriodId: string;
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
}

interface PreviewData {
  orderId: string;
  orderNo: string;
  payPrice: number;
  perPeriod: PerPeriod[];
  theoreticalTotal: number;
  totalRemainsHours: number;
  isAllUnconsumed: boolean;
}

const SEASON_LABELS: Record<string, string> = {
  spring: "春", summer: "暑", autumn: "秋", winter: "寒",
};

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderId: string;
  orderNo: string;
  onSuccess: () => void;
}

export function OrderRefundDialog({ open, onOpenChange, orderId, orderNo, onSuccess }: Props) {
  const { roles, isSuperAdmin } = useAuth();
  const isHighPriv = isSuperAdmin || roles.includes("campus_admin");

  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [actualAmount, setActualAmount] = useState<string>(""); // 字符串便于编辑
  const [differenceReason, setDifferenceReason] = useState("");
  const [comment, setComment] = useState("");
  const [confirmText, setConfirmText] = useState("");

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setPreview(null);
    setActualAmount("");
    setDifferenceReason("");
    setComment("");
    setConfirmText("");
    fetch(`/api/refunds/order/preview?orderId=${orderId}`)
      .then((r) => r.json())
      .then((j) => {
        if (j.success) {
          const data: PreviewData = j.data;
          setPreview(data);
          setActualAmount((data.theoreticalTotal / 100).toFixed(2));
        } else {
          toast.error(j.error?.message ?? "加载预览失败");
          onOpenChange(false);
        }
      })
      .finally(() => setLoading(false));
  }, [open, orderId, onOpenChange]);

  // 解析实际金额（元 → 分）
  const actualAmountFen = (() => {
    const n = Number(actualAmount);
    if (!Number.isFinite(n) || n < 0) return -1;
    return Math.round(n * 100);
  })();

  const theoreticalTotal = preview?.theoreticalTotal ?? 0;
  const diff = actualAmountFen >= 0 ? actualAmountFen - theoreticalTotal : 0;
  const isOver = diff > 0;
  const isUnder = diff < 0;
  const requiresReason = diff !== 0;
  const requiresOverConfirm = isOver;

  // 提交校验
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
      const res = await fetch("/api/refunds/order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId,
          actualAmount: actualAmountFen,
          differenceReason: differenceReason.trim() || undefined,
          comment: comment.trim() || undefined,
          confirmText: requiresOverConfirm ? confirmText : undefined,
        }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success("整单退费申请已提交，等待财务审批");
        onOpenChange(false);
        onSuccess();
      } else {
        toast.error(json.error?.message ?? "提交失败");
      }
    } catch {
      toast.error("提交失败，请重试");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>整单退费 — 订单 {orderNo}</DialogTitle>
          <DialogDescription>
            理论值由系统自动计算（按比例退未消耗课时学费 + 未确认收入教材）。实际退款金额可与家长协商后填写差额。
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="py-8 text-center text-muted-foreground">
            <Loader2 className="mx-auto h-5 w-5 animate-spin" />
            <p className="mt-2 text-sm">加载理论值...</p>
          </div>
        ) : preview ? (
          <div className="space-y-4">
            {/* 提示 banner */}
            <div className={`rounded-md border p-3 text-sm ${preview.isAllUnconsumed ? "border-blue-200 bg-blue-50 text-blue-800" : "border-amber-200 bg-amber-50 text-amber-800"}`}>
              {preview.isAllUnconsumed
                ? `📋 本订单所有期未消耗课时，理论可全额退（学费 + 教材），订单实付 ¥${formatMoney(preview.payPrice)}`
                : `⚠️ 订单已开始消耗课时，按业务规则：教材已确认收入的不退，仅按未消耗课时比例退学费`}
            </div>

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
                            {p.seasonYear ?? ""}{SEASON_LABELS[p.season] ?? p.season}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-xs">
                        {p.consumedHours > 0 ? (
                          <span>已消耗 {p.consumedHours}/{p.periodHours} · 剩余 <span className="font-semibold">{p.remainsHours}</span></span>
                        ) : (
                          <span className="text-blue-700">未消耗 0/{p.periodHours}</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right">¥{formatMoney(p.theoreticalTuition)}</td>
                      <td className="px-3 py-2 text-right">
                        {p.textbookRevenueRecognized ? (
                          <span className="text-muted-foreground text-xs">已确认收入 不退</span>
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
                    <td className="px-3 py-2" colSpan={4}>理论退款合计（{preview.perPeriod.length} 期）</td>
                    <td className="px-3 py-2 text-right">¥{formatMoney(preview.theoreticalTotal)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* 实际金额 */}
            <div className="space-y-2">
              <Label className="text-sm">
                实际退款金额（元）<span className="text-destructive">*</span>
              </Label>
              <div className="flex gap-2 items-center">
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
                    ? "如：客户投诉补偿额外退 ¥xxx，已经领导审批同意"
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
          >
            {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            提交退费申请
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
