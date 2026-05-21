"use client";

/**
 * 标记争议 Dialog（HQ / franchisee 均可触发）
 *
 * 表单：争议说明（必填，≥10 字 ≤2000）
 * 仅 status∈{1,2,3} 可进入争议态（service 二次守卫）
 */

import { useEffect, useState } from "react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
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

export function SettlementMarkDisputeDialog({ open, onOpenChange, settlementId, onSuccess }: Props) {
  const [remark, setRemark] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => { if (open) setRemark(""); }, [open]);

  const remarkLen = remark.trim().length;
  const canSubmit = remarkLen >= 10 && remarkLen <= 2000;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) { toast.error("争议说明至少 10 字"); return; }
    setSubmitting(true);
    try {
      const r = await fetch(`/api/franchise-settlements/${settlementId}/dispute`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ remark: remark.trim() }),
      });
      const j = await r.json();
      if (j.success) {
        toast.success("已标记为争议");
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
            <DialogTitle>标记争议</DialogTitle>
            <DialogDescription>
              请说明争议原因（至少 10 字），便于 HQ 财务介入核对。进入争议态后需 HQ 重置才能恢复待确认。
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2 py-2">
            <Label htmlFor="d-remark">争议说明</Label>
            <Textarea
              id="d-remark"
              placeholder="例如：本月营收聚合金额与实际收款不符，多算了 ¥xxx，请核对"
              value={remark}
              onChange={(e) => setRemark(e.target.value)}
              maxLength={2000}
              rows={5}
            />
            <div className={`text-xs ${remarkLen < 10 ? "text-destructive" : "text-muted-foreground"}`}>
              {remarkLen} / 10 字（最多 2000）
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>取消</Button>
            <Button type="submit" variant="destructive" disabled={!canSubmit || submitting}>
              {submitting ? "提交中..." : "提交争议"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
