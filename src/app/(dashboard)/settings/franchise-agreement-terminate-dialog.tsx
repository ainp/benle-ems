"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import type { FranchiseAgreementRow } from "./franchise-agreements-sub-tab";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agreement: FranchiseAgreementRow | null;
  onSuccess: () => void;
}

export function FranchiseAgreementTerminateDialog({ open, onOpenChange, agreement, onSuccess }: Props) {
  const [reason, setReason] = useState("");
  const { mutate } = useMutation();

  useEffect(() => { if (open) setReason(""); }, [open]);

  async function handleSubmit() {
    if (!agreement) return;
    if (reason.trim().length < 10) { toast.error("终止原因至少 10 字"); return; }
    const result = await mutate(`/api/franchise-agreements/${agreement.id}/terminate`, "POST", { reason: reason.trim() });
    if (result) {
      toast.success("协议已终止");
      onOpenChange(false); onSuccess();
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>终止加盟协议</DialogTitle>
          <DialogDescription>
            终止后 status=0，无法恢复；后续月结分润仍按已生效区间记账，但不再创建新分润记录。
            如需变更条款请重新签订协议。
          </DialogDescription>
        </DialogHeader>
        {agreement && (
          <div className="text-sm bg-muted/30 rounded p-3 mb-2">
            <div>合同：<span className="font-mono">{agreement.contractNo}</span></div>
            <div>加盟商：{agreement.organization?.name}</div>
          </div>
        )}
        <div>
          <Label>终止原因 <span className="text-red-500">*</span>（至少 10 字）</Label>
          <Textarea rows={4} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="如：加盟商主动解约 + 双方协商一致 + 财务结清最后一期分润" />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button variant="destructive" onClick={handleSubmit}>确认终止</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
