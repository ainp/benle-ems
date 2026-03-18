"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatMoney } from "@/lib/money";
import type { OrderDetail } from "./order-detail-types";
import { DISCOUNT_TYPE_MAP } from "./order-detail-types";

interface Props {
  items: OrderDetail["items"];
  discountLogs: OrderDetail["discountLogs"];
}

export function OrderItemsCard({ items, discountLogs }: Props) {
  return (
    <>
      <Card>
        <CardHeader><CardTitle className="text-base">订单项目</CardTitle></CardHeader>
        <CardContent>
          <div className="space-y-2">
            {items.map((item) => (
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

      {discountLogs.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">优惠明细</CardTitle></CardHeader>
          <CardContent>
            <div className="space-y-2">
              {discountLogs.map((log) => (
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
      )}
    </>
  );
}
