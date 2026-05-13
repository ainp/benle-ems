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
      const created = await mutate("/api/refunds/by-period", "POST", {
        orderItemId, seqNos: [seqNo], reason: reason.trim() || undefined,
      });
      if (!created) return;
      toast.success("已提交退费申请，请等待财务审批");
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
              <p className="text-xs text-muted-foreground">提交后由财务审批，通过后才会真正退款并扣减班级课时余额。</p>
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
            {submitting ? "提交中..." : "提交申请"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
