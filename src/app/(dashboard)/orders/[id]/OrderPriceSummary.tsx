"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { formatMoney } from "@/lib/money";
import type { OrderDetail } from "./types";

// 订单价格摘要卡片
export function OrderPriceSummary({ order }: { order: OrderDetail }) {
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">价格摘要</CardTitle></CardHeader>
      <CardContent className="space-y-2 text-sm">
        <div className="flex justify-between">
          <span className="text-muted-foreground">商品总价</span>
          <span>{formatMoney(order.totalPrice)}</span>
        </div>
        {order.discountPrice > 0 && (
          <div className="flex justify-between">
            <span className="text-muted-foreground">优惠减免</span>
            <span className="text-green-600">-{formatMoney(order.discountPrice)}</span>
          </div>
        )}
        {order.adjustPrice !== 0 && (
          <div className="flex justify-between">
            <span className="text-muted-foreground">调价</span>
            <span>{order.adjustPrice < 0 ? "-" : "+"}{formatMoney(Math.abs(order.adjustPrice))}</span>
          </div>
        )}
        {order.walletPrice > 0 && (
          <div className="flex justify-between">
            <span className="text-muted-foreground">钱包抵扣</span>
            <span className="text-green-600">-{formatMoney(order.walletPrice)}</span>
          </div>
        )}
        <Separator />
        <div className="flex justify-between font-medium text-base">
          <span>实付金额</span>
          <span>{formatMoney(order.payPrice)}</span>
        </div>
      </CardContent>
    </Card>
  );
}
