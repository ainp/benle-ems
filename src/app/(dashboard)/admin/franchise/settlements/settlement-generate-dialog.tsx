"use client";

/**
 * 生成月结 Dialog（仅 HQ）
 *
 * 表单：加盟商 + 月份 + force 覆盖
 *
 * 提交映射：POST /api/franchise-settlements
 *   - 命中现有 status=1 + force=true → 算法重算覆盖
 *   - 命中现有 status≠1 → service 直接拒（ALREADY_EXISTS / INVALID_STATE），UI 显示错误
 */

import { useState, useEffect } from "react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  orgs: Array<{ id: string; code: string; name: string; type: string }>;
  defaultPeriodMonth: string;
  onSuccess: () => void;
}

export function SettlementGenerateDialog({ open, onOpenChange, orgs, defaultPeriodMonth, onSuccess }: Props) {
  const [orgId, setOrgId] = useState<string>("");
  const [periodMonth, setPeriodMonth] = useState(defaultPeriodMonth);
  const [force, setForce] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // 打开时重置
  useEffect(() => {
    if (open) {
      setOrgId("");
      setPeriodMonth(defaultPeriodMonth);
      setForce(false);
    }
  }, [open, defaultPeriodMonth]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!orgId) { toast.error("请选择加盟商"); return; }
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodMonth)) { toast.error("月份格式：YYYY-MM"); return; }
    setSubmitting(true);
    try {
      const r = await fetch("/api/franchise-settlements", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ organizationId: orgId, periodMonth, force }),
      });
      const j = await r.json();
      if (j.success) {
        toast.success(force ? "月结已重新生成" : "月结已生成");
        onSuccess();
      } else {
        toast.error(j.error?.message ?? "生成失败");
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
            <DialogTitle>生成月结</DialogTitle>
            <DialogDescription>
              算法：当月已到账 Payment（status=10）聚合 → 套用当月生效协议的 royaltyRate × royaltyBase → 叠加月管理费。
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="g-org">加盟商</Label>
              <Select value={orgId} onValueChange={setOrgId}>
                <SelectTrigger id="g-org"><SelectValue placeholder="选择加盟商" /></SelectTrigger>
                <SelectContent>
                  {orgs.length === 0
                    ? <SelectItem value="__empty__" disabled>暂无加盟商</SelectItem>
                    : orgs.map((o) => (
                        <SelectItem key={o.id} value={o.id}>
                          {o.name} <span className="text-xs text-muted-foreground ml-2 font-mono">{o.code}</span>
                        </SelectItem>
                      ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="g-month">月份（YYYY-MM）</Label>
              <Input
                id="g-month"
                placeholder="2026-05"
                value={periodMonth}
                onChange={(e) => setPeriodMonth(e.target.value.trim())}
              />
            </div>

            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <Checkbox checked={force} onCheckedChange={(v) => setForce(!!v)} />
              <span>覆盖重算（仅在该月份已有 status=1 待确认 时生效）</span>
            </label>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>取消</Button>
            <Button type="submit" disabled={submitting || !orgId}>{submitting ? "提交中..." : "生成"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
