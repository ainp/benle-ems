"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import type { RenewEligibilityState } from "./use-create-order";

interface Props {
  renewEligibility: RenewEligibilityState | null;
  effectiveBusinessType: "new" | "renew";
  override: "new" | "renew" | null;
  overrideReason: string;
  onOverride: (target: "new" | "renew" | null, reason: string) => void;
}

const TYPE_LABEL: Record<"new" | "renew", string> = { new: "招新", renew: "续费" };

export function BusinessTypeCard({
  renewEligibility, effectiveBusinessType, override, overrideReason, onOverride,
}: Props) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [draftReason, setDraftReason] = useState("");

  if (!renewEligibility) {
    return (
      <div className="rounded-md border border-dashed bg-muted/30 px-3 py-2 text-sm text-muted-foreground">
        选择学生 + 课程后将自动判定业务类型（招新 / 续费）
      </div>
    );
  }

  const isOverridden = override != null;
  const auto = renewEligibility.autoBusinessType;
  const targetIfSwitch: "new" | "renew" = effectiveBusinessType === "new" ? "renew" : "new";

  function openOverrideDialog() {
    setDraftReason(isOverridden ? overrideReason : "");
    setDialogOpen(true);
  }

  function confirmOverride() {
    if (draftReason.trim().length < 10) return;
    onOverride(targetIfSwitch, draftReason.trim());
    setDialogOpen(false);
  }

  function revertOverride() {
    onOverride(null, "");
  }

  return (
    <div className="rounded-md border bg-card px-3 py-2">
      <div className="flex items-center gap-3 flex-wrap">
        <span className="text-sm font-medium">业务类型：</span>
        <Badge variant={effectiveBusinessType === "renew" ? "default" : "outline"}>
          {TYPE_LABEL[effectiveBusinessType]}
        </Badge>
        {isOverridden && (
          <Badge variant="destructive" className="text-xs">已手动覆盖系统判定</Badge>
        )}
        <span className="text-xs text-muted-foreground ml-auto">
          {renewEligibility.perCategory.map((c, i) => (
            <span key={c.categoryId} className="mr-3">
              {i > 0 && "・"}category #{c.categoryId.slice(0, 6)} {c.result.eligible ? "✓ 续费" : "✗ 招新"}
              <span className="ml-1">
                (rolling {c.result.rollingHours}/{c.result.rollingThreshold}・seasonal {c.result.seasonalHours}/{c.result.seasonalThreshold})
              </span>
            </span>
          ))}
        </span>
      </div>
      <div className="mt-1 flex items-center gap-2">
        <span className="text-xs text-muted-foreground">
          系统判定：<strong>{TYPE_LABEL[auto]}</strong>
          {isOverridden && <>，已被覆盖为 <strong>{TYPE_LABEL[effectiveBusinessType]}</strong>（原因：{overrideReason}）</>}
        </span>
        {!isOverridden && (
          <Button size="sm" variant="outline" onClick={openOverrideDialog}>
            切换为「{TYPE_LABEL[targetIfSwitch]}」
          </Button>
        )}
        {isOverridden && (
          <Button size="sm" variant="ghost" onClick={revertOverride}>
            恢复系统判定（{TYPE_LABEL[auto]}）
          </Button>
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>手动覆盖业务类型为「{TYPE_LABEL[targetIfSwitch]}」</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <p className="text-sm text-muted-foreground">
              系统按历史课时判定为「{TYPE_LABEL[auto]}」。覆盖将写入订单审计字段，原因 ≥10 字。
            </p>
            <Textarea
              rows={3}
              placeholder="请填写覆盖原因（≥10 字）"
              value={draftReason}
              onChange={(e) => setDraftReason(e.target.value)} />
            <p className="text-xs text-muted-foreground">{draftReason.trim().length} / 10</p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>取消</Button>
            <Button onClick={confirmOverride} disabled={draftReason.trim().length < 10}>
              确认覆盖
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
