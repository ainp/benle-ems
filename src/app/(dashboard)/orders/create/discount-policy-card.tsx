"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { formatMoney } from "@/lib/money";
import { Circle, CircleDot, Lock } from "lucide-react";
import { discountPolicyTypeLabels } from "../../settings/settings-types";
import type { DiscountPolicyOption } from "./types";

interface Props {
  policies: DiscountPolicyOption[];
  selectedIds: string[];
  onToggle: (id: string) => void;
  hasAnnualItem: boolean;
  autoRenewalPolicyIds: string[];
  customAmounts: Record<string, number>;
  onCustomAmountChange: (policyId: string, amount: number) => void;
}

interface DisplayState {
  disabled: boolean;
  /** 锁定勾选（不可改的视觉强勾选） */
  locked: boolean;
  disabledLabel: string;
}

function getDisplayState(
  policy: DiscountPolicyOption,
  hasAnnualItem: boolean,
  autoRenewalPolicyIds: string[],
): DisplayState {
  // type=3 续费优惠：随 SKU 绑定自动应用
  if (policy.type === 3) {
    const isAuto = autoRenewalPolicyIds.includes(policy.id);
    return isAuto
      ? { disabled: true, locked: true, disabledLabel: "随 SKU 自动应用" }
      : { disabled: true, locked: false, disabledLabel: "无 SKU 绑定此档" };
  }
  // type=1 招新固定减免：需订单含招新优惠 SKU
  if (policy.type === 1 && policy.scope === 1 && !hasAnnualItem) {
    return { disabled: true, locked: false, disabledLabel: "仅招新优惠可用" };
  }
  // type=2 特殊定价：不受 scope 过滤
  return { disabled: false, locked: false, disabledLabel: "" };
}

export function DiscountPolicyCard({
  policies, selectedIds, onToggle, hasAnnualItem, autoRenewalPolicyIds,
  customAmounts, onCustomAmountChange,
}: Props) {
  if (policies.length === 0) return null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          优惠政策
          <span className="text-xs font-normal text-muted-foreground ml-2">
            （单选；续费优惠由 SKU 绑定自动应用，不可改）
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {policies.map((p) => {
          const checked = selectedIds.includes(p.id);
          const { disabled, locked, disabledLabel } = getDisplayState(p, hasAnnualItem, autoRenewalPolicyIds);
          const needsCustomAmount = p.type === 1 && p.value === 0;
          const valueDesc = p.type === 2
            ? `${formatMoney(p.value)}/季（按课时数比例计算）`
            : (p.value > 0 ? `减免 ${formatMoney(p.value)}` : "自定义减免金额");

          const containerCls = locked
            ? "border-primary bg-primary/5 opacity-90 cursor-not-allowed"
            : disabled
              ? "opacity-50 cursor-not-allowed"
              : checked
                ? "border-primary bg-primary/5 cursor-pointer"
                : "cursor-pointer hover:bg-muted/50";

          return (
            <div key={p.id} className="space-y-2">
              <button
                type="button"
                disabled={disabled}
                onClick={() => onToggle(p.id)}
                className={`flex items-start gap-3 rounded-md border p-3 w-full text-left transition-colors ${containerCls}`}
              >
                <span className="mt-0.5 shrink-0">
                  {locked
                    ? <Lock className="h-4 w-4 text-primary" />
                    : checked
                      ? <CircleDot className="h-4 w-4 text-primary" />
                      : <Circle className="h-4 w-4 text-muted-foreground" />
                  }
                </span>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium text-sm">{p.name}</span>
                    <Badge variant="outline" className="text-xs">{discountPolicyTypeLabels[p.type] ?? ""}</Badge>
                    {disabled && (
                      <Badge variant="secondary" className="text-xs">{disabledLabel}</Badge>
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground mt-0.5">
                    {valueDesc}
                    {p.description && <span className="ml-2">· {p.description}</span>}
                  </div>
                </div>
              </button>
              {checked && needsCustomAmount && (
                <div className="ml-10 flex items-center gap-2">
                  <span className="text-sm text-muted-foreground">减免金额：</span>
                  <Input
                    type="number"
                    min={0}
                    step={1}
                    placeholder="输入减免金额（元）"
                    className="w-48"
                    value={customAmounts[p.id] || ""}
                    onChange={(e) => onCustomAmountChange(p.id, Number(e.target.value) || 0)}
                  />
                  <span className="text-sm text-muted-foreground">元</span>
                </div>
              )}
            </div>
          );
        })}
        {selectedIds.length > 0 && policies.some((p) => selectedIds.includes(p.id) && p.needApproval) && (
          <p className="text-xs text-amber-600 mt-2">
            此订单使用了优惠政策，创建后需审批
          </p>
        )}
      </CardContent>
    </Card>
  );
}
