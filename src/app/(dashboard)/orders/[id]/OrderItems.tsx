"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMoney } from "@/lib/money";
import type { OrderDetail } from "./types";

// 订单项目列表卡片
export function OrderItems({ order }: { order: OrderDetail }) {
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">订单项目</CardTitle></CardHeader>
      <CardContent>
        <div className="space-y-2">
          {order.items.map((item) => (
            <div key={item.id} className="flex items-center justify-between rounded-md bg-muted/50 px-4 py-3">
              <div>
                <p className="text-sm font-medium">{item.courseName}</p>
                <p className="text-xs text-muted-foreground">
                  {item.skuName || `${item.period}课时包`} · {item.period}课时
                  {item.seasonTag && ` · ${item.seasonTag}`}
                </p>
              </div>
              <div className="text-right">
                <p className="text-sm font-medium">{formatMoney(item.payPrice)}</p>
                {item.originalPrice !== item.payPrice && (
                  <p className="text-xs text-muted-foreground line-through">{formatMoney(item.originalPrice)}</p>
                )}
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
