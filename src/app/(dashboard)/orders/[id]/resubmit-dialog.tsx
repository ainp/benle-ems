"use client";

import { useState, useEffect } from "react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { toast } from "sonner";
import { formatMoney } from "@/lib/money";
import { collectAutoRenewalPolicyIds } from "@/lib/discount";
import { useMutation } from "@/hooks/use-fetch";
import { DiscountPolicyCard } from "../create/discount-policy-card";
import type { DiscountPolicyOption, PriceResult } from "../create/types";
import type { OrderDetail } from "./order-detail-types";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: OrderDetail;
  onSuccess: () => void;
}

export function ResubmitDialog({ open, onOpenChange, order, onSuccess }: Props) {
  const { mutate } = useMutation();
  const [policies, setPolicies] = useState<DiscountPolicyOption[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [customAmounts, setCustomAmounts] = useState<Record<string, number>>({});
  const [remark, setRemark] = useState(order.remark || "");
  const [priceResult, setPriceResult] = useState<PriceResult | null>(null);
  const [calcLoading, setCalcLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // 加载优惠政策列表
  useEffect(() => {
    if (!open) return;
    fetch("/api/discount-policies?simple=true")
      .then((r) => r.json())
      .then((j) => { if (j.success) setPolicies(j.data); });
  }, [open]);

  // 打开时初始化：从订单现有的优惠政策恢复选中状态
  useEffect(() => {
    if (!open) return;
    const ids = order.orderDiscounts.map((od) => od.discountPolicyId);
    setSelectedIds(ids);
    setPriceResult(null);
    setRemark(order.remark || "");
    setCustomAmounts({});
  }, [open, order]);

  // 订单中是否含招新优惠 SKU（决定 scope=1 政策是否可选）
  const hasAnnualItem = order.items.some((i) => i.sku?.isAnnualPlan === true);
  // 续费业务订单下自动应用的续费政策 ID（基于 SKU 绑定）
  const autoRenewalPolicyIds = collectAutoRenewalPolicyIds(
    order.items.map((i) => ({ renewalDiscountPolicyId: i.sku?.renewalDiscountPolicyId ?? null })),
  );

  function togglePolicy(policyId: string) {
    setSelectedIds((prev) => {
      if (prev.includes(policyId)) {
        setCustomAmounts((a) => { const n = { ...a }; delete n[policyId]; return n; });
        return [];
      }
      setCustomAmounts({});
      return [policyId];
    });
    setPriceResult(null);
  }

  function updateCustomAmount(policyId: string, amount: number) {
    setCustomAmounts((prev) => ({ ...prev, [policyId]: amount }));
    setPriceResult(null);
  }

  // 构建 payload（自定义金额：元→分）
  function buildPayload() {
    const amountsInFen: Record<string, number> = {};
    for (const [id, yuan] of Object.entries(customAmounts)) {
      if (yuan > 0 && selectedIds.includes(id)) {
        amountsInFen[id] = Math.round(yuan * 100);
      }
    }
    return {
      discountPolicyIds: selectedIds,
      discountPolicyAmounts: Object.keys(amountsInFen).length > 0 ? amountsInFen : undefined,
    };
  }

  async function handleCalcPrice() {
    setCalcLoading(true);
    try {
      // 调用专用的重提交预览 API（复用 calc-price，需传完整订单信息）
      const calcPayload = buildPayload();
      const res = await fetch(`/api/orders/${order.id}/calc-resubmit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(calcPayload),
      });
      const json = await res.json();
      if (json.success) setPriceResult(json.data);
      else toast.error(json.error?.message || "计算失败");
    } catch {
      toast.error("网络错误");
    } finally {
      setCalcLoading(false);
    }
  }

  async function handleSubmit() {
    setSubmitting(true);
    const payload = buildPayload();
    const result = await mutate(`/api/orders/${order.id}`, "PUT", {
      _action: "resubmit",
      ...payload,
      remark: remark || undefined,
    });
    setSubmitting(false);
    if (!result) return;
    toast.success(selectedIds.length > 0 ? "已重新提交审批" : "已重新提交");
    onOpenChange(false);
    onSuccess();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {selectedIds.length > 0 ? "编辑优惠政策并重新提交审批" : "编辑优惠政策并重新提交"}
          </DialogTitle>
        </DialogHeader>

        {/* 订单项只读展示 */}
        <div className="space-y-1">
          <p className="text-sm font-medium text-muted-foreground">订单项（不可修改）</p>
          {order.items.map((item) => (
            <div key={item.id} className="flex justify-between text-sm bg-muted/50 rounded px-3 py-1.5">
              <span>{item.courseName}{item.skuName ? ` · ${item.skuName}` : ""}</span>
              <span className="text-muted-foreground">
                {item.period > 0 ? `${item.period}课时` : `×${1}`} · {formatMoney(item.originalPrice)}
              </span>
            </div>
          ))}
        </div>

        <Separator />

        {/* 优惠政策选择 */}
        <DiscountPolicyCard
          policies={policies}
          selectedIds={selectedIds}
          onToggle={togglePolicy}
          hasAnnualItem={hasAnnualItem}
          autoRenewalPolicyIds={autoRenewalPolicyIds}
          customAmounts={customAmounts}
          onCustomAmountChange={updateCustomAmount}
        />

        {/* 备注 */}
        <div className="space-y-1">
          <p className="text-sm font-medium text-muted-foreground">备注</p>
          <Input
            placeholder="订单备注（可选）"
            value={remark}
            onChange={(e) => setRemark(e.target.value)}
          />
        </div>

        <Separator />

        {/* 价格预览 */}
        {priceResult && (
          <div className="space-y-2">
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">商品总价</span>
              <span>{formatMoney(priceResult.totalPrice)}</span>
            </div>
            {priceResult.discountLogs.map((log, i) => (
              <div key={i} className="flex justify-between text-sm">
                <span className="text-muted-foreground">{log.discountName}</span>
                <span className="text-green-600">-{formatMoney(log.discountPrice)}</span>
              </div>
            ))}
            <Separator />
            <div className="flex justify-between font-medium">
              <span>应付金额</span>
              <span className="text-lg">{formatMoney(priceResult.payPrice)}</span>
            </div>
          </div>
        )}

        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={handleCalcPrice} disabled={calcLoading}>
            {calcLoading ? "计算中..." : "计算价格"}
          </Button>
          <Button onClick={handleSubmit} disabled={submitting}>
            {submitting ? "提交中..." : selectedIds.length > 0 ? "重新提交审批" : "重新提交"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
