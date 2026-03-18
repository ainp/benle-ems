"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { OrderDetail } from "./types";

// 订单基础信息卡片
export function OrderBasicInfo({ order }: { order: OrderDetail }) {
  return (
    <Card>
      <CardHeader><CardTitle className="text-base">基础信息</CardTitle></CardHeader>
      <CardContent className="space-y-2 text-sm">
        <div className="flex justify-between">
          <span className="text-muted-foreground">学生</span>
          <span>{order.student.name}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">手机号</span>
          <span>{order.student.mobile || "-"}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">校区</span>
          <span>{order.campus.name}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">销售</span>
          <span>{order.seller?.nickname || "-"}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-muted-foreground">创建时间</span>
          <span>{new Date(order.createdAt).toLocaleString("zh-CN")}</span>
        </div>
        {order.payTime && (
          <div className="flex justify-between">
            <span className="text-muted-foreground">支付时间</span>
            <span>{new Date(order.payTime).toLocaleString("zh-CN")}</span>
          </div>
        )}
        {order.remark && (
          <div className="flex justify-between">
            <span className="text-muted-foreground">备注</span>
            <span>{order.remark}</span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
