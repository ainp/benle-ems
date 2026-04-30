"use client";

import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import { formatMoney } from "@/lib/money";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orderItemId: string;
  seqNo: number;
  onDone: () => void;
}

interface Preview {
  totalAmount: number;
  totalHours: number;
  totalTuition: number;
  totalTextbook: number;
}

export function PeriodRefundDialog({ open, onOpenChange, orderItemId, seqNo, onDone }: Props) {
  const [reason, setReason] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { mutate } = useMutation();

  useEffect(() => {
    if (!open) return;
    setReason(""); setPreview(null); setError(null);
    const params = new URLSearchParams({ orderItemId, seqNos: String(seqNo) });
    fetch(`/api/refunds/by-period?${params.toString()}`)
      .then((r) => r.json())
      .then((j) => { if (j.success) setPreview(j.data); else setError(j.error?.message ?? "预览失败"); })
      .catch(() => setError("网络错误"));
  }, [open, orderItemId, seqNo]);

  async function handleSubmit() {
    setSubmitting(true);
    try {
      // 1. 创建申请
      const created = await mutate("/api/refunds/by-period", "POST", {
        orderItemId, seqNos: [seqNo], reason: reason.trim() || undefined,
      });
      if (!created) { toast.error("创建失败"); return; }
      // 2. 立即审批通过（MVP：同一会话直接审批）
      const refundId = (created as { id: string }).id;
      const approved = await mutate(`/api/refunds/${refundId}/approve-period`, "POST", {});
      if (!approved) { toast.error("审批失败"); return; }
      toast.success(`已退费 ¥${formatMoney((approved as { refundAmount: number }).refundAmount)}`);
      onOpenChange(false);
      onDone();
    } finally { setSubmitting(false); }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>按期退费 — 第 {seqNo} 期</DialogTitle></DialogHeader>
        <div className="space-y-3 py-2 text-sm">
          {error && <p className="text-destructive">{error}</p>}
          {preview && (
            <div className="space-y-1">
              <p>该期 <strong>{preview.totalHours}</strong> 课时未消耗，可整期退费：</p>
              <p>学费 {formatMoney(preview.totalTuition)}　教材 {formatMoney(preview.totalTextbook)}</p>
              <p className="font-medium">合计退款：<span className="text-destructive">{formatMoney(preview.totalAmount)}</span></p>
              <p className="text-xs text-muted-foreground">审批通过后，班级课时余额会同步扣减。</p>
            </div>
          )}
          <div className="space-y-1.5">
            <label className="text-xs text-muted-foreground">退费原因（可选）</label>
            <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="如 学员退学" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button variant="destructive" onClick={handleSubmit} disabled={submitting || !preview}>
            {submitting ? "处理中..." : "确认退费"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
