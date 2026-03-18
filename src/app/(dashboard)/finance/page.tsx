"use client";

import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CreditCard, CheckCircle } from "lucide-react";
import { usePaginatedFetch, useMutation } from "@/hooks/use-fetch";
import { useCampusStore } from "@/hooks/use-campus";
import { formatMoney } from "@/lib/money";
import { toast } from "sonner";
import { type PaymentRow, PAY_STATUS } from "./finance-types";
import { FinanceSuperviseTab } from "./finance-supervise-tab";

export default function FinancePage() {
  const { mutate } = useMutation();
  const [tab, setTab] = useState("payments");
  const { data: payments, total: payTotal, loading: payLoading, fetchData: fetchPayments } = usePaginatedFetch<PaymentRow>();
  const [payPage, setPayPage] = useState(1);
  const { campusId } = useCampusStore();

  const loadPayments = useCallback(() => {
    if (!campusId) return;
    fetchPayments(`/api/payments?page=${payPage}&pageSize=20&campusId=${campusId}`);
  }, [campusId, payPage, fetchPayments]);

  useEffect(() => {
    if (tab === "payments") loadPayments();
  }, [tab, loadPayments]);

  async function handleSimulatePay(payment: PaymentRow) {
    if (!confirm(`模拟支付成功：${payment.no}（${formatMoney(payment.price)}）？`)) return;
    const result = await mutate(`/api/payments/${payment.id}`, "POST");
    if (result) { toast.success("支付成功，课时已生成"); loadPayments(); }
    else toast.error("操作失败");
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">财务管理</h1>
        <p className="mt-1 text-sm text-muted-foreground">支付、退款和对账管理</p>
      </div>
      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="payments">支付管理</TabsTrigger>
          <TabsTrigger value="supervise">监管核对</TabsTrigger>
        </TabsList>
        <TabsContent value="payments" className="space-y-4">
          {payLoading ? (
            <p className="text-center text-muted-foreground py-8">加载中...</p>
          ) : payments.length === 0 ? (
            <div className="text-center py-16">
              <CreditCard className="mx-auto h-12 w-12 text-muted-foreground/50" />
              <p className="mt-4 text-muted-foreground">暂无支付记录</p>
            </div>
          ) : (
            <div className="rounded-md border overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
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
                            ? new Date(p.successTime).toLocaleString("zh-CN")
                            : new Date(p.createdAt).toLocaleString("zh-CN")}
                        </TableCell>
                        <TableCell className="text-right">
                          {p.status === 0 && (
                            <Button variant="ghost" size="sm" className="h-7 text-xs"
                              onClick={() => handleSimulatePay(p)}>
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
          )}
          {payTotal > 20 && (
            <div className="flex justify-center gap-2">
              <Button variant="outline" size="sm" disabled={payPage <= 1}
                onClick={() => setPayPage((p) => p - 1)}>上一页</Button>
              <span className="text-sm text-muted-foreground leading-8">{payPage} / {Math.ceil(payTotal / 20)}</span>
              <Button variant="outline" size="sm" disabled={payPage >= Math.ceil(payTotal / 20)}
                onClick={() => setPayPage((p) => p + 1)}>下一页</Button>
            </div>
          )}
        </TabsContent>
        <TabsContent value="supervise">
          {campusId && <FinanceSuperviseTab campusId={campusId} />}
        </TabsContent>
      </Tabs>
    </div>
  );
}
