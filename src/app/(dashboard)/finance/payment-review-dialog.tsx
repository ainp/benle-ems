"use client";

/**
 * 财务对账弹窗（offline / wechat / alipay 共用）
 *
 * - offline: 显示凭证图片 + 「通过」/「拒绝（作废凭证 + 订单回到待支付）」
 * - wechat/alipay: 显示渠道流水号 + 「通过」/「标记异常（不回退订单）」
 */

import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Loader2, CheckCircle, XCircle, AlertTriangle, Copy } from "lucide-react";
import { formatMoney } from "@/lib/money";
import { toast } from "sonner";
import { type PaymentRow, SUB_CHANNEL_LABEL, BIZ_TYPE_LABEL, PAY_METHOD_LABEL } from "./finance-types";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  payment: PaymentRow | null;
  onSuccess: () => void;
}

export function PaymentReviewDialog({ open, onOpenChange, payment, onSuccess }: Props) {
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [previewImage, setPreviewImage] = useState<string | null>(null);

  if (!payment) return null;

  const images = Array.isArray(payment.proofImages) ? payment.proofImages : [];
  const channelLabel = payment.subChannel ? SUB_CHANNEL_LABEL[payment.subChannel] || payment.subChannel : "";
  const methodLabel = payment.payMethod ? PAY_METHOD_LABEL[payment.payMethod] || payment.payMethod : "未知";
  const isOffline = payment.payMethod === "offline";
  // 只读模式：reviewStatus !== 1 表示已处理（通过/拒绝/异常），仅展示历史记录
  const readonly = payment.reviewStatus !== 1;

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
        let msg: string;
        if (action === "approve") {
          msg = payment!.bizType === "deposit" ? "对账通过，定金已到账" : "对账通过，订单已对账";
        } else if (action === "reject") {
          msg = "凭证已作废，订单已退回到待支付";
        } else {
          msg = "已标记对账异常，财务工单已生成";
        }
        toast.success(msg);
        onOpenChange(false);
        setComment("");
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

  function copyChannelOrderNo() {
    if (!payment?.channelOrderNo) return;
    navigator.clipboard.writeText(payment.channelOrderNo);
    toast.success("流水号已复制");
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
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

            {/* offline 显示凭证图片；wechat/alipay 显示对账提示 */}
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
            ) : (
              !readonly && (
                <div className="rounded-md border border-blue-200 bg-blue-50 p-3 text-sm space-y-1">
                  <p className="font-medium text-blue-900">{methodLabel}支付对账</p>
                  <p className="text-blue-800">
                    请到{methodLabel}商户后台核对该流水号是否已结算到公司银行账户（T+1）。
                    确认入账后点「通过」；如发现渠道方说收款但银行账户没收到，点「标记对账异常」生成财务工单。
                  </p>
                </div>
              )
            )}

            {/* 已处理（reviewStatus !== 1）→ 展示对账历史；待对账 → 填写审核意见 */}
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
            ) : (
              <div className="space-y-1">
                <Label className="text-sm">
                  {isOffline ? "审核意见（拒绝时必填）" : "对账说明（标记异常时必填）"}
                </Label>
                <Textarea
                  placeholder={isOffline ? "请输入审核意见..." : "请说明异常情况（如：商户后台显示收款但公司账户未到账）..."}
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
            ) : (
              <>
                {isOffline ? (
                  <Button
                    variant="destructive"
                    onClick={() => handleAction("reject")}
                    disabled={submitting}
                  >
                    {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    <XCircle className="mr-1 h-4 w-4" />拒绝（作废凭证）
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    className="border-amber-400 text-amber-700 hover:bg-amber-50"
                    onClick={() => handleAction("anomaly")}
                    disabled={submitting}
                  >
                    {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                    <AlertTriangle className="mr-1 h-4 w-4" />标记对账异常
                  </Button>
                )}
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
