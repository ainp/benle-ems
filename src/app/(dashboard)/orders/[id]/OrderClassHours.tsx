"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatMoney } from "@/lib/money";
import type { OrderDetail } from "./types";

// 订单课时账户卡片
export function OrderClassHours({ order }: { order: OrderDetail }) {
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">课时账户</CardTitle></CardHeader>
      <CardContent>
        {order.classHours.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {order.status === 0 ? "待支付后生成" : "无课时记录"}
          </p>
        ) : (
          <div className="space-y-2">
            {order.classHours.map((ch) => (
              <div key={ch.id} className="rounded-md bg-muted/50 px-3 py-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">课时</span>
                  <span>{ch.periodRemains} / {ch.period}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">学费</span>
                  <span>{formatMoney(ch.tuitionRemains)} / {formatMoney(ch.tuition)}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
