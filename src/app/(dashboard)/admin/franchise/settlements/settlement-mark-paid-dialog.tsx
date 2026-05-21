"use client";

/**
 * 标记已付款 Dialog（HQ / franchisee 均可触发）
 *
 * 表单：发票号（可选 ≤100）+ 发票链接（可选 ≤500）+ 备注（可选 ≤2000）
 */

import { useEffect, useState } from "react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import type { SettlementRow } from "./page";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settlementId: string;
  onSuccess: (updated: SettlementRow) => void;
}

export function SettlementMarkPaidDialog({ open, onOpenChange, settlementId, onSuccess }: Props) {
  const [invoiceNo, setInvoiceNo] = useState("");
  const [invoiceUrl, setInvoiceUrl] = useState("");
  const [remark, setRemark] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) { setInvoiceNo(""); setInvoiceUrl(""); setRemark(""); }
  }, [open]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const body: Record<string, string> = {};
      if (invoiceNo.trim()) body.invoiceNo = invoiceNo.trim();
      if (invoiceUrl.trim()) body.invoiceUrl = invoiceUrl.trim();
      if (remark.trim()) body.remark = remark.trim();
      const r = await fetch(`/api/franchise-settlements/${settlementId}/paid`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await r.json();
      if (j.success) {
        toast.success("已标记为已付款");
        onSuccess(j.data);
      } else {
        toast.error(j.error?.message ?? "操作失败");
      }
    } catch {
      toast.error("网络异常");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>标记已付款</DialogTitle>
            <DialogDescription>登记发票号 / 链接（可选），用于后续核销与对账。</DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="p-no">发票号</Label>
              <Input id="p-no" placeholder="可选" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} maxLength={100} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="p-url">发票链接</Label>
              <Input id="p-url" placeholder="可选 https://..." value={invoiceUrl} onChange={(e) => setInvoiceUrl(e.target.value)} maxLength={500} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="p-remark">备注</Label>
              <Textarea id="p-remark" placeholder="可选" value={remark} onChange={(e) => setRemark(e.target.value)} maxLength={2000} rows={3} />
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>取消</Button>
            <Button type="submit" disabled={submitting}>{submitting ? "提交中..." : "确认已付款"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
