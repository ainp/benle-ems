"use client";

import { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { formatMoney } from "@/lib/money";

type RefundPlanItem = {
  classHourId: string;
  periods: number;
  unitPrice: number;
  amount: number;
  orderNo: string | null;
  orderCreatedAt: string | null;
  courseName: string | null;
};

type Preview = {
  refundAmount: number;
  refundPeriods: number;
  plan: RefundPlanItem[];
};

interface Props {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  studentId: string;
  courseId: string;
  courseName: string;
  maxPeriods: number;
  onSubmitted?: () => void;
}

export function ClassHourRefundDialog({
  open,
  onOpenChange,
  studentId,
  courseId,
  courseName,
  maxPeriods,
  onSubmitted,
}: Props) {
  const [periods, setPeriods] = useState("");
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);

  function reset() {
    setPeriods("");
    setReason("");
    setPreview(null);
  }

  async function doPreview() {
    const n = Number(periods);
    if (!Number.isInteger(n) || n <= 0) return toast.error("请输入正整数课时数");
    if (n > maxPeriods) return toast.error(`最多可退 ${maxPeriods} 节`);

    setLoading(true);
    try {
      const res = await fetch("/api/refunds/class-hour", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ studentId, courseId, refundPeriods: n }),
      });
      const j = await res.json();
      if (!j.success) {
        toast.error(j.error?.message || "预览失败");
        return;
      }
      setPreview(j.data);
    } finally {
      setLoading(false);
    }
  }

  async function doSubmit() {
    if (!preview) return toast.error("请先预览");
    setLoading(true);
    try {
      const res = await fetch("/api/refunds/class-hour?submit=1", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          studentId,
          courseId,
          refundPeriods: preview.refundPeriods,
          reason: reason || undefined,
        }),
      });
      const j = await res.json();
      if (!j.success) {
        toast.error(j.error?.message || "提交失败");
        return;
      }
      toast.success("退款申请已提交，等待财务审批");
      reset();
      onOpenChange(false);
      onSubmitted?.();
    } finally {
      setLoading(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) reset();
        onOpenChange(o);
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>申请退课 — {courseName}</DialogTitle>
        </DialogHeader>

        <div className="space-y-3 text-sm">
          <div className="text-muted-foreground">
            可退课时：<span className="text-foreground font-medium">{maxPeriods} 节</span>
            ，按 FIFO（先买先退）跨多订单计算
          </div>

          <div>
            <Label>退课课时数</Label>
            <div className="mt-1 flex gap-2">
              <Input
                type="number"
                min={1}
                max={maxPeriods}
                value={periods}
                onChange={(e) => {
                  setPeriods(e.target.value);
                  setPreview(null);
                }}
                placeholder={`1 ~ ${maxPeriods}`}
              />
              <Button type="button" variant="outline" onClick={doPreview} disabled={loading || !periods}>
                预览金额
              </Button>
            </div>
          </div>

          {preview && (
            <div className="rounded-md border bg-muted/30 p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-medium">退款金额</span>
                <Badge variant="default">{formatMoney(preview.refundAmount)}</Badge>
              </div>
              <Separator />
              <div className="text-xs text-muted-foreground">FIFO 扣减计划（先买先退）：</div>
              <div className="space-y-1 text-xs">
                {preview.plan.map((p, i) => (
                  <div key={p.classHourId} className="flex items-center justify-between">
                    <span>
                      {i + 1}. {p.orderNo ?? "-"} · 单价 {formatMoney(p.unitPrice)}
                    </span>
                    <span className="font-medium">
                      退 {p.periods} 节 = {formatMoney(p.amount)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div>
            <Label>退款原因</Label>
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="可选"
              rows={2}
              className="mt-1"
            />
          </div>

          <p className="text-xs text-muted-foreground">
            提交后将创建待审批的退款申请，财务审批通过后才会实际扣减课时。教材不参与退款。
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button onClick={doSubmit} disabled={loading || !preview}>
            提交审批
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
