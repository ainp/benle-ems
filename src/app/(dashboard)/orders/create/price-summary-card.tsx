"use client";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Plus } from "lucide-react";
import { formatMoney } from "@/lib/money";
import { PriceResult } from "./types";

interface PriceSummaryCardProps {
  rawTotal: number;
  priceResult: PriceResult | null;
  hasItems: boolean;
  calcLoading: boolean;
  submitting: boolean;
  hasDiscountPolicies?: boolean;
  onCalcPrice: () => void;
  onSubmit: () => void;
}

// 价格摘要卡片（右侧栏）
export function PriceSummaryCard({
  rawTotal,
  priceResult,
  hasItems,
  calcLoading,
  submitting,
  hasDiscountPolicies,
  onCalcPrice,
  onSubmit,
}: PriceSummaryCardProps) {
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">价格摘要</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        <div className="flex justify-between text-sm">
          <span className="text-muted-foreground">商品总价</span>
          <span>{formatMoney(rawTotal)}</span>
        </div>

        {priceResult && (
          <>
            {priceResult.discountLogs
              .filter((log) => log.discountType !== 5) // 定金抵扣已单独显示
              .map((log, i) => (
              <div key={i} className="flex justify-between text-sm">
                <span className="text-muted-foreground">{log.discountName}</span>
                <span className="text-green-600">-{formatMoney(log.discountPrice)}</span>
              </div>
            ))}
            {priceResult.depositPrice > 0 && (
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">定金抵扣</span>
                <span className="text-green-600">-{formatMoney(priceResult.depositPrice)}</span>
              </div>
            )}
            <Separator />
            <div className="flex justify-between font-medium">
              <span>应付金额</span>
              <span className="text-lg">{formatMoney(priceResult.payPrice)}</span>
            </div>
          </>
        )}

        {!priceResult && hasItems && (
          <>
            <Separator />
            <div className="flex justify-between font-medium">
              <span>预估金额</span>
              <span className="text-lg">{formatMoney(rawTotal)}</span>
            </div>
          </>
        )}

        <div className="space-y-2 pt-2">
          <Button className="w-full" variant="outline" onClick={onCalcPrice}
            disabled={calcLoading || !hasItems}>
            {calcLoading ? "计算中..." : "计算价格"}
          </Button>
          <Button className="w-full" onClick={onSubmit}
            disabled={submitting || !hasItems}>
            <Plus className="mr-2 h-4 w-4" />
            {submitting ? "提交中..." : "创建订单"}
          </Button>
        </div>
        {hasDiscountPolicies && (
          <p className="text-xs text-amber-600 text-center">此订单使用了优惠政策，创建后需审批</p>
        )}
      </CardContent>
    </Card>
  );
}
