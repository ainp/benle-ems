"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { formatMoney } from "@/lib/money";
import { Circle, CircleDot } from "lucide-react";
import type { DiscountPolicyOption } from "./types";

interface Props {
  policies: DiscountPolicyOption[];
  selectedIds: string[];
  onToggle: (id: string) => void;
  /** 当前订单中所有课程项的 period 列表 */
  itemPeriods: number[];
  /** 自定义金额（元）：policyId → 金额 */
  customAmounts: Record<string, number>;
  onCustomAmountChange: (policyId: string, amount: number) => void;
}

export function DiscountPolicyCard({
  policies, selectedIds, onToggle, itemPeriods,
  customAmounts, onCustomAmountChange,
}: Props) {
  if (policies.length === 0) return null;

  const hasAnnualItem = itemPeriods.some((p) => p >= 160);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          优惠政策
          <span className="text-xs font-normal text-muted-foreground ml-2">（单选，点击已选项可取消）</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        {policies.map((p) => {
          const checked = selectedIds.includes(p.id);
          const typeLabel = p.type === 1 ? "固定减免" : "特殊定价";
          const needsCustomAmount = p.type === 1 && p.value === 0;
          const valueDesc = p.type === 1
            ? (p.value > 0 ? `减免 ${formatMoney(p.value)}` : "自定义减免金额")
            : `${formatMoney(p.value)}/季（按课时数比例计算）`;

          // scope=1 且非 type=2 的政策，仅年报可用
          const disabled = p.type !== 2 && p.scope === 1 && !hasAnnualItem;

          return (
            <div key={p.id} className="space-y-2">
              <button
                type="button"
                disabled={disabled}
                onClick={() => onToggle(p.id)}
                className={`flex items-start gap-3 rounded-md border p-3 w-full text-left transition-colors ${
                  disabled
                    ? "opacity-50 cursor-not-allowed"
                    : checked
                      ? "border-primary bg-primary/5 cursor-pointer"
                      : "cursor-pointer hover:bg-muted/50"
                }`}
              >
                <span className="mt-0.5 shrink-0">
                  {checked
                    ? <CircleDot className="h-4 w-4 text-primary" />
                    : <Circle className="h-4 w-4 text-muted-foreground" />
                  }
                </span>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-sm">{p.name}</span>
                    <Badge variant="outline" className="text-xs">{typeLabel}</Badge>
                    {disabled && (
                      <Badge variant="secondary" className="text-xs">仅年报可用</Badge>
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
