"use client";

// 支付管理标签页组件

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { CreditCard, CheckCircle } from "lucide-react";
import { formatMoney } from "@/lib/money";
import { PaymentRow, PAY_STATUS } from "./types";

interface PaymentTabProps {
  payments: PaymentRow[];
  loading: boolean;
  total: number;
  page: number;
  onPageChange: (page: number) => void;
  onSimulatePay: (payment: PaymentRow) => void;
}

export function PaymentTab({
  payments,
  loading,
  total,
  page,
  onPageChange,
  onSimulatePay,
}: PaymentTabProps) {
  // SWR 模式：有缓存数据时直接展示，仅首次加载显示骨架态
  if (loading && payments.length === 0) {
    return <p className="text-center text-muted-foreground py-8">加载中...</p>;
  }

  if (!loading && payments.length === 0) {
    return (
      <div className="text-center py-16">
        <CreditCard className="mx-auto h-12 w-12 text-muted-foreground/50" />
        <p className="mt-4 text-muted-foreground">暂无支付记录</p>
      </div>
    );
  }

  return (
    <>
      <div className="rounded-lg border overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>支付单号</TableHead>
              <TableHead>订单号</TableHead>
              <TableHead>学生</TableHead>
              <TableHead>校区</TableHead>
              <TableHead className="text-right">金额</TableHead>
              <TableHead>状态</TableHead>
              <TableHead>时间</TableHead>
              <TableHead className="text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {payments.map((p) => {
              const st = PAY_STATUS[p.status] || { label: "未知", variant: "outline" as const };
              return (
                <TableRow key={p.id}>
                  <TableCell className="font-mono text-xs">{p.no}</TableCell>
                  <TableCell className="font-mono text-xs">{p.order.no}</TableCell>
                  <TableCell>{p.order.student.name}</TableCell>
                  <TableCell className="text-xs">{p.order.campus.name}</TableCell>
                  <TableCell className="text-right font-medium">{formatMoney(p.price)}</TableCell>
                  <TableCell><Badge variant={st.variant}>{st.label}</Badge></TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {p.successTime
                      ? new Date(p.successTime).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })
                      : new Date(p.createdAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}
                  </TableCell>
                  <TableCell className="text-right">
                    {p.status === 0 && (
                      <Button variant="ghost" size="sm" className="h-7 text-xs"
                        onClick={() => onSimulatePay(p)}>
                        <CheckCircle className="mr-1 h-3 w-3" />模拟支付
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      {total > 20 && (
        <div className="flex justify-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}>上一页</Button>
          <span className="text-sm text-muted-foreground leading-8">{page} / {Math.ceil(total / 20)}</span>
          <Button variant="outline" size="sm" disabled={page >= Math.ceil(total / 20)}
            onClick={() => onPageChange(page + 1)}>下一页</Button>
        </div>
      )}
    </>
  );
}
