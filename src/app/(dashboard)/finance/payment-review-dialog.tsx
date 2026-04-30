"use client";

/**
 * 财务审核线下支付凭证弹窗
 * 显示凭证图片 + 通过/拒绝操作
 */

import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Loader2, CheckCircle, XCircle } from "lucide-react";
import { formatMoney } from "@/lib/money";
import { toast } from "sonner";
import { type PaymentRow, SUB_CHANNEL_LABEL, BIZ_TYPE_LABEL } from "./finance-types";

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
  const channelLabel = payment.subChannel ? SUB_CHANNEL_LABEL[payment.subChannel] || payment.subChannel : "-";

  async function handleAction(reviewStatus: 2 | 3) {
    if (reviewStatus === 3 && !comment.trim()) {
      toast.error("拒绝时请填写原因");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/payments/${payment!.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reviewStatus,
          reviewComment: comment.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (json.success) {
        const passMsg = payment!.bizType === "deposit" ? "审核通过，定金已到账" : "审核通过，订单已支付";
        toast.success(reviewStatus === 2 ? passMsg : "已拒绝");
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

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>审核线下支付</DialogTitle>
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
                <span className="text-muted-foreground">渠道：</span>
                <Badge variant="outline">{channelLabel}</Badge>
              </div>
              {payment.channelOrderNo && (
                <div className="col-span-2">
                  <span className="text-muted-foreground">流水号：</span>
                  <span className="font-mono text-xs">{payment.channelOrderNo}</span>
                </div>
              )}
              {payment.proofRemark && (
                <div className="col-span-2">
                  <span className="text-muted-foreground">备注：</span>
                  {payment.proofRemark}
                </div>
              )}
            </div>

            {/* 凭证图片 */}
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

            {/* 审核意见 */}
            <div className="space-y-1">
              <Label className="text-sm">审核意见（拒绝时必填）</Label>
              <Textarea
                placeholder="请输入审核意见..."
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                rows={2}
              />
            </div>
          </div>

          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              variant="destructive"
              onClick={() => handleAction(3)}
              disabled={submitting}
            >
              {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              <XCircle className="mr-1 h-4 w-4" />拒绝
            </Button>
            <Button
              onClick={() => handleAction(2)}
              disabled={submitting}
            >
              {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              <CheckCircle className="mr-1 h-4 w-4" />通过
            </Button>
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
