"use client";

/**
 * 财务对账弹窗（offline / wechat / alipay 共用 — v3.6 起 offline 也走三出口闭环）
 *
 * - offline reviewStatus=1（status=5 已支付待对账）:
 *     凭证图片 + 三按钮「通过」/「标记对账异常（进三出口）」/「拒绝（作废凭证 → 回退到待支付，让销售重传）」
 * - wechat/alipay reviewStatus=1（status=10 已收款）:
 *     渠道流水号 + 二按钮「通过」/「标记异常（不回退订单）」
 * - reviewStatus=3 + (offline status=5 || wechat/alipay status=10):
 *     对账异常处理面板（重新对账通过 / 金额不符退款 / 确认丢账关闭）
 */

import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2, CheckCircle, XCircle, AlertTriangle, Copy, Banknote, Ban } from "lucide-react";
import { formatMoney } from "@/lib/money";
import { toast } from "sonner";
import { type PaymentRow, SUB_CHANNEL_LABEL, BIZ_TYPE_LABEL, PAY_METHOD_LABEL } from "./finance-types";

type ReconcileAction = "reapprove" | "mismatch" | "lost";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  payment: PaymentRow | null;
  onSuccess: () => void;
}

export function PaymentReviewDialog({ open, onOpenChange, payment, onSuccess }: Props) {
  const [comment, setComment] = useState("");
  const [actualAmountYuan, setActualAmountYuan] = useState(""); // 仅"金额不符退款"用，输入"元"
  const [reconcileAction, setReconcileAction] = useState<ReconcileAction | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  // 刚标记对账异常时本地兜底：父组件 reviewPayment 引用未更新前先让 UI 跳到三出口面板
  const [localAnomalyMark, setLocalAnomalyMark] = useState<{ comment: string; time: Date } | null>(null);

  function handleOpenChange(next: boolean) {
    if (!next) {
      setComment("");
      setActualAmountYuan("");
      setReconcileAction(null);
      setLocalAnomalyMark(null);
    }
    onOpenChange(next);
  }

  if (!payment) return null;

  const images = Array.isArray(payment.proofImages) ? payment.proofImages : [];
  const channelLabel = payment.subChannel ? SUB_CHANNEL_LABEL[payment.subChannel] || payment.subChannel : "";
  const methodLabel = payment.payMethod ? PAY_METHOD_LABEL[payment.payMethod] || payment.payMethod : "未知";
  const isOffline = payment.payMethod === "offline";
  // 对账异常处理面板（v3.6 起 offline 也走三出口）：
  //   - offline:        reviewStatus=3 + status=5（已支付待对账，钱可能没到）
  //   - wechat/alipay:  reviewStatus=3 + status=10（已收款，但实到/订单价对不上）
  // 本地刚标记完异常 → 立即切换到三出口面板（省去关闭重开一次）
  const isReconcileAnomaly =
    (payment.reviewStatus === 3 &&
      ((isOffline && payment.status === 5) || (!isOffline && payment.status === 10))) ||
    !!localAnomalyMark;
  const isReviewing = payment.reviewStatus === 1 && !localAnomalyMark;
  // 只读模式：既不是待对账，也不是可处理的对账异常
  const readonly = !isReviewing && !isReconcileAnomaly;

  async function handleReconcileAction(action: ReconcileAction) {
    if (comment.trim().length < 2) {
      toast.error("请填写说明（至少 2 字）");
      return;
    }
    let actualFen: number | null = null;
    if (action === "mismatch") {
      const yuan = parseFloat(actualAmountYuan);
      if (!Number.isFinite(yuan) || yuan <= 0) {
        toast.error("请填写有效的实际到账金额（元）");
        return;
      }
      actualFen = Math.round(yuan * 100);
      if (actualFen === payment!.price) {
        toast.error("实际到账金额等于订单金额，请改走「重新对账通过」");
        return;
      }
    }
    setSubmitting(true);
    try {
      const pathMap: Record<ReconcileAction, string> = {
        reapprove: "reapprove",
        mismatch: "mismatch-refund",
        lost: "close-lost",
      };
      const body: Record<string, unknown> = { reviewComment: comment.trim() };
      if (action === "mismatch" && actualFen !== null) body.actualAmount = actualFen;
      const res = await fetch(`/api/payments/${payment!.id}/reconcile/${pathMap[action]}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (json.success) {
        const msgMap: Record<ReconcileAction, string> = {
          reapprove: "已重新对账通过，订单已对账",
          mismatch: `已建退款工单（实到 ${formatMoney(actualFen ?? 0)}），等待财务审批`,
          lost: "已确认丢账，订单已关闭，副作用已回滚",
        };
        toast.success(msgMap[action]);
        handleOpenChange(false);
        onSuccess();
      } else {
        toast.error(json.error?.message || "操作失败");
      }
    } catch {
      toast.error("操作失败");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAction(action: "approve" | "reject" | "anomaly") {
    if (action !== "approve" && !comment.trim()) {
      toast.error(action === "reject" ? "作废凭证时请填写原因" : "标记异常时请填写说明");
      return;
    }

    setSubmitting(true);
    try {
      let res;
      if (action === "anomaly") {
        res = await fetch(`/api/payments/${payment!.id}/anomaly`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reviewComment: comment.trim() }),
        });
      } else {
        res = await fetch(`/api/payments/${payment!.id}/review`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            reviewStatus: action === "approve" ? 2 : 3,
            reviewComment: comment.trim() || undefined,
          }),
        });
      }
      const json = await res.json();
      if (json.success) {
        if (action === "anomaly") {
          // 不关弹窗，直接切到三出口处理面板（省去用户再点一次"详情"重开弹窗）
          toast.success("已标记对账异常，请选择处理方式");
          setLocalAnomalyMark({ comment: comment.trim(), time: new Date() });
          setComment("");
          setReconcileAction(null);
          onSuccess();
        } else {
          const msg =
            action === "approve"
              ? payment!.bizType === "deposit"
                ? "对账通过，定金已到账"
                : "对账通过，订单已对账"
              : "凭证已作废，订单已退回到待支付";
          toast.success(msg);
          handleOpenChange(false);
          onSuccess();
        }
      } else {
        toast.error(json.error?.message || "操作失败");
      }
    } catch {
      toast.error("操作失败");
    } finally {
      setSubmitting(false);
    }
  }

  function copyChannelOrderNo() {
    if (!payment?.channelOrderNo) return;
    navigator.clipboard.writeText(payment.channelOrderNo);
    toast.success("流水号已复制");
  }

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {readonly ? "支付单详情" : "财务对账"} — {methodLabel}{channelLabel ? `/${channelLabel}` : ""}
            </DialogTitle>
            <DialogDescription>支付单号：{payment.no}</DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {/* 基本信息 */}
            <div className="grid grid-cols-2 gap-2 text-sm">
              <div>
                <span className="text-muted-foreground">类型：</span>
                {BIZ_TYPE_LABEL[payment.bizType] || payment.bizType}
              </div>
              <div>
                <span className="text-muted-foreground">学生：</span>
                {payment.order?.student.name || payment.deposit?.student.name || "-"}
              </div>
              <div>
                <span className="text-muted-foreground">校区：</span>
                {payment.order?.campus.name || payment.deposit?.campus.name || "-"}
              </div>
              <div>
                <span className="text-muted-foreground">金额：</span>
                <span className="font-semibold">{formatMoney(payment.price)}</span>
              </div>
              <div>
                <span className="text-muted-foreground">支付方式：</span>
                <Badge variant="outline">{methodLabel}{channelLabel ? `/${channelLabel}` : ""}</Badge>
              </div>
              {payment.channelOrderNo && (
                <div className="col-span-2 flex items-center gap-1">
                  <span className="text-muted-foreground shrink-0">渠道流水号：</span>
                  <span className="font-mono text-xs break-all">{payment.channelOrderNo}</span>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 shrink-0"
                    onClick={copyChannelOrderNo}
                    title="复制流水号"
                  >
                    <Copy className="h-3 w-3" />
                  </Button>
                </div>
              )}
              {payment.proofRemark && (
                <div className="col-span-2">
                  <span className="text-muted-foreground">备注：</span>
                  {payment.proofRemark}
                </div>
              )}
            </div>

            {/* 异常态：顶部统一显示红 banner（三种支付方式共用） */}
            {isReconcileAnomaly && (
              <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm space-y-1">
                <p className="font-medium text-destructive">对账异常 — 待处理</p>
                <p className="text-destructive/80">
                  当前 Payment.reviewStatus=3，订单卡在「已支付待对账」。
                  {isOffline
                    ? "请核实凭证真伪 + 银行流水实际到账情况后，"
                    : `请到${methodLabel}商户后台核实实际到账情况后，`}
                  选择以下三种处理路径之一。
                </p>
              </div>
            )}

            {/* offline 显示凭证图片；wechat/alipay 显示对账提示（仅 reviewing 时） */}
            {isOffline ? (
              <div className="space-y-2">
                <Label className="text-sm font-medium">支付凭证（{images.length}张）</Label>
                <div className="grid grid-cols-4 gap-2">
                  {images.map((url, i) => (
                    <button
                      key={i}
                      className="rounded-lg border overflow-hidden aspect-square hover:ring-2 ring-primary transition-all"
                      onClick={() => setPreviewImage(url)}
                    >
                      <img src={url} alt={`凭证${i + 1}`} className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              </div>
            ) : isReviewing ? (
              <div className="rounded-md border border-blue-200 bg-blue-50 p-3 text-sm space-y-1">
                <p className="font-medium text-blue-900">{methodLabel}支付对账</p>
                <p className="text-blue-800">
                  请到{methodLabel}商户后台核对该流水号是否已结算到公司银行账户（T+1）。
                  确认入账后点「通过」；如发现渠道方说收款但银行账户没收到，点「标记对账异常」生成财务工单。
                </p>
              </div>
            ) : null}

            {/* 已通过 / 凭证被拒：展示对账历史；待对账 + 对账异常：填写说明 */}
            {readonly ? (
              <div className="space-y-2 rounded-md border bg-muted/30 p-3 text-sm">
                <div className="font-medium">对账记录</div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <span className="text-muted-foreground">结果：</span>
                    {payment.reviewStatus === 2 && <span className="text-green-700 font-medium">已通过</span>}
                    {payment.reviewStatus === 3 && (
                      <span className="text-destructive font-medium">
                        {isOffline ? "凭证被拒（作废）" : "对账异常"}
                      </span>
                    )}
                  </div>
                  {payment.reviewer && (
                    <div><span className="text-muted-foreground">操作人：</span>{payment.reviewer.nickname}</div>
                  )}
                  {payment.reviewTime && (
                    <div className="col-span-2">
                      <span className="text-muted-foreground">时间：</span>
                      {new Date(payment.reviewTime).toLocaleString("zh-CN")}
                    </div>
                  )}
                  {payment.reviewComment && (
                    <div className="col-span-2">
                      <span className="text-muted-foreground">说明：</span>
                      <span className="whitespace-pre-wrap">{payment.reviewComment}</span>
                    </div>
                  )}
                </div>
              </div>
            ) : isReconcileAnomaly ? (
              <>
                {/* 上方已展示对账记录；下方显示历史 + 处理面板 */}
                <div className="space-y-2 rounded-md border bg-muted/30 p-3 text-sm">
                  <div className="font-medium">历史标记{localAnomalyMark ? "（刚刚）" : ""}</div>
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    {payment.reviewer && !localAnomalyMark && (
                      <div><span className="text-muted-foreground">操作人：</span>{payment.reviewer.nickname}</div>
                    )}
                    {(payment.reviewTime || localAnomalyMark) && (
                      <div>
                        <span className="text-muted-foreground">时间：</span>
                        {new Date(localAnomalyMark?.time ?? payment.reviewTime!).toLocaleString("zh-CN")}
                      </div>
                    )}
                    {(payment.reviewComment || localAnomalyMark) && (
                      <div className="col-span-2">
                        <span className="text-muted-foreground">说明：</span>
                        <span className="whitespace-pre-wrap">{localAnomalyMark?.comment ?? payment.reviewComment}</span>
                      </div>
                    )}
                  </div>
                </div>
                {!reconcileAction ? (
                  <div className="space-y-2">
                    <Label className="text-sm font-medium">选择处理方式</Label>
                    <div className="grid gap-2">
                      <Button
                        variant="outline"
                        className="justify-start border-green-500/60 text-green-700 hover:bg-green-50"
                        onClick={() => setReconcileAction("reapprove")}
                      >
                        <CheckCircle className="mr-2 h-4 w-4" />
                        <span className="text-left">
                          <div className="font-medium">重新对账通过</div>
                          <div className="text-xs text-muted-foreground">财务先前误判，钱其实已到公司账户</div>
                        </span>
                      </Button>
                      <Button
                        variant="outline"
                        className="justify-start border-orange-500/60 text-orange-700 hover:bg-orange-50"
                        onClick={() => setReconcileAction("mismatch")}
                      >
                        <Banknote className="mr-2 h-4 w-4" />
                        <span className="text-left">
                          <div className="font-medium">金额不符退款</div>
                          <div className="text-xs text-muted-foreground">到账金额与订单价不一致 → 建退款工单退给客户</div>
                        </span>
                      </Button>
                      <Button
                        variant="outline"
                        className="justify-start border-destructive/60 text-destructive hover:bg-destructive/5"
                        onClick={() => setReconcileAction("lost")}
                      >
                        <Ban className="mr-2 h-4 w-4" />
                        <span className="text-left">
                          <div className="font-medium">确认丢账并关闭</div>
                          <div className="text-xs text-muted-foreground">公司没收到钱（渠道方退回/拒结算） → 关单 + 回滚课时</div>
                        </span>
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2 rounded-md border bg-muted/10 p-3">
                    <div className="flex items-center justify-between">
                      <Label className="text-sm font-medium">
                        {reconcileAction === "reapprove" && "重新对账通过"}
                        {reconcileAction === "mismatch" && "金额不符退款"}
                        {reconcileAction === "lost" && "确认丢账并关闭"}
                      </Label>
                      <Button variant="ghost" size="sm" className="h-6 text-xs" onClick={() => setReconcileAction(null)}>
                        ← 重选
                      </Button>
                    </div>
                    {reconcileAction === "mismatch" && (
                      <div className="space-y-1">
                        <Label className="text-xs">实际到账金额（元，订单应付 {formatMoney(payment.price)}）</Label>
                        <Input
                          type="number"
                          step="0.01"
                          min="0"
                          placeholder="如 80.00"
                          value={actualAmountYuan}
                          onChange={(e) => setActualAmountYuan(e.target.value)}
                        />
                        <p className="text-xs text-muted-foreground">
                          系统将自动创建 Refund(refundType=6) 工单，金额={formatMoney(actualAmountYuan ? Math.round(parseFloat(actualAmountYuan) * 100) || 0 : 0)} 进入财务退款审批。
                        </p>
                      </div>
                    )}
                    {reconcileAction === "lost" && (
                      <p className="text-xs text-destructive">
                        ⚠️ 操作不可撤销：订单将直接 5→30，课时全回收，优惠券/线索码/定金释放。仅在已到{methodLabel}商户后台**核实公司未收到款**时使用。
                      </p>
                    )}
                    <div>
                      <Label className="text-xs">说明（必填）</Label>
                      <Textarea
                        placeholder={
                          reconcileAction === "reapprove" ? "如：商户后台已到账，先前看错流水"
                          : reconcileAction === "mismatch" ? "如：实际到账少于订单价，渠道扣手续费"
                          : "如：渠道方已退回，公司账户未收到款"
                        }
                        value={comment}
                        onChange={(e) => setComment(e.target.value)}
                        rows={2}
                      />
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="space-y-1">
                <Label className="text-sm">
                  {isOffline
                    ? "审核意见（拒绝凭证 / 标记异常时必填）"
                    : "对账说明（标记异常时必填）"}
                </Label>
                <Textarea
                  placeholder={
                    isOffline
                      ? "拒绝凭证 → 销售重传；标记异常 → 进三出口处理"
                      : "请说明异常情况（如：商户后台显示收款但公司账户未到账）..."
                  }
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  rows={2}
                />
              </div>
            )}
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            {readonly ? (
              <Button variant="outline" onClick={() => onOpenChange(false)}>关闭</Button>
            ) : isReconcileAnomaly ? (
              <>
                <Button variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>取消</Button>
                {reconcileAction && (
                  <Button
                    variant={reconcileAction === "lost" ? "destructive" : "default"}
                    className={
                      reconcileAction === "reapprove" ? "bg-green-600 hover:bg-green-700"
                      : reconcileAction === "mismatch" ? "bg-orange-600 hover:bg-orange-700"
                      : undefined
                    }
                    onClick={() => handleReconcileAction(reconcileAction)}
                    disabled={submitting}
                  >
                    {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    确认{reconcileAction === "reapprove" ? "重新对账通过" : reconcileAction === "mismatch" ? "创建退款工单" : "确认丢账并关闭"}
                  </Button>
                )}
              </>
            ) : (
              <>
                {isOffline && (
                  <Button
                    variant="destructive"
                    onClick={() => handleAction("reject")}
                    disabled={submitting}
                    title="凭证一眼是错的 → 作废凭证，订单回到待支付，销售可重传"
                  >
                    {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    <XCircle className="mr-1 h-4 w-4" />拒绝（作废凭证）
                  </Button>
                )}
                <Button
                  variant="outline"
                  className="border-amber-400 text-amber-700 hover:bg-amber-50"
                  onClick={() => handleAction("anomaly")}
                  disabled={submitting}
                  title="钱可能没到 / 金额不符 → 进对账异常三出口闭环"
                >
                  {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  <AlertTriangle className="mr-1 h-4 w-4" />标记对账异常
                </Button>
                <Button
                  onClick={() => handleAction("approve")}
                  disabled={submitting}
                >
                  {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  <CheckCircle className="mr-1 h-4 w-4" />通过
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 图片预览弹窗 */}
      <Dialog open={!!previewImage} onOpenChange={() => setPreviewImage(null)}>
        <DialogContent className="max-w-3xl p-2">
          {previewImage && (
            <img src={previewImage} alt="凭证预览" className="w-full h-auto rounded" />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
