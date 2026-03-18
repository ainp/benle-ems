"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
}

export function PromotionCodeBatchDialog({ open, onOpenChange, onSuccess }: Props) {
  const [batchCount, setBatchCount] = useState("10");
  const [batchDeduct, setBatchDeduct] = useState("");
  const { mutate } = useMutation();

  async function handleBatchCreate() {
    const amt = parseFloat(batchDeduct);
    if (!amt || amt <= 0) { toast.error("请输入正确的抵扣金额"); return; }
    const result = await mutate("/api/promotion-codes/batch", "POST", {
      count: parseInt(batchCount, 10) || 10,
      concessionType: 1,
      deductAmount: Math.round(amt * 100),
    });
    if (result) {
      toast.success("优惠码生成成功");
      onOpenChange(false);
      setBatchDeduct("");
      onSuccess();
    } else {
      toast.error("生成失败");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>批量生成优惠码</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>数量</Label>
            <Input type="number" value={batchCount} onChange={(e) => setBatchCount(e.target.value)} min={1} max={1000} />
          </div>
          <div className="space-y-2">
            <Label>抵扣金额（元）</Label>
            <Input type="number" value={batchDeduct} onChange={(e) => setBatchDeduct(e.target.value)} placeholder="例如: 100" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleBatchCreate}>确认生成</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
