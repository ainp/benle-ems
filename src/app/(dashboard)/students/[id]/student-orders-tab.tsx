"use client";
import { Receipt } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";

import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { format } from "date-fns";
import { formatMoney } from "@/lib/money";
import { type StudentDetail, ORDER_STATUS } from "./student-detail-types";

interface Props {
  orders: StudentDetail["orders"];
}

export function StudentOrdersTab({ orders }: Props) {
  if (orders.length === 0) {
    return <EmptyState size="sm" icon={Receipt} title="暂无订单记录" />;
  }

  return (
    <div className="space-y-3">
      {orders.map((order) => {
        const status = ORDER_STATUS[order.status] || ORDER_STATUS[0];
        return (
          <Card key={order.id}>
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div>
                  <span className="font-medium text-sm">{order.no}</span>
                  <p className="text-xs text-muted-foreground">
                    {format(new Date(order.createdAt), "yyyy-MM-dd HH:mm")}
                  </p>
                </div>
                <div className="text-right">
                  <Badge variant={status.variant}>{status.label}</Badge>
                  <p className="mt-1 font-medium">{formatMoney(order.payPrice)}</p>
                </div>
              </div>
              {order.items.length > 0 && (
                <div className="mt-2 space-y-1">
                  {order.items.map((item) => (
                    <p key={item.id} className="text-xs text-muted-foreground">
                      {item.courseName} × {item.period}节 = {formatMoney(item.payPrice)}
                    </p>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
