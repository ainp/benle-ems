"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatMoney } from "@/lib/money";
import type { OrderDetail } from "./types";
import { DISCOUNT_TYPE_MAP } from "./types";

// 订单优惠明细卡片
export function OrderDiscountLogs({ order }: { order: OrderDetail }) {
  if (order.discountLogs.length === 0) return null;

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">优惠明细</CardTitle></CardHeader>
      <CardContent>
        <div className="space-y-2">
          {order.discountLogs.map((log) => (
            <div key={log.id} className="flex items-center justify-between text-sm rounded-md bg-muted/50 px-4 py-2">
              <div>
                <Badge variant="secondary" className="mr-2">
                  {DISCOUNT_TYPE_MAP[log.discountType] || "其他"}
                </Badge>
                <span>{log.discountName || "-"}</span>
              </div>
              <div className="text-right">
                <span className="text-green-600">-{formatMoney(log.discountPrice)}</span>
                <span className="text-xs text-muted-foreground ml-2">
                  {formatMoney(log.beforePrice)} → {formatMoney(log.afterPrice)}
                </span>
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
