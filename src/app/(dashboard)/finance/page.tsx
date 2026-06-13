"use client";

import { useEffect, useState, useCallback, useRef, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem,
  DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { CreditCard, ChevronDown } from "lucide-react";
import { usePaginatedFetch, useMutation } from "@/hooks/use-fetch";
import { useCampusStore } from "@/hooks/use-campus";
import { formatMoney } from "@/lib/money";
import { toast } from "sonner";
import { type PaymentRow, PAY_STATUS, REVIEW_STATUS, PAY_METHOD_LABEL, SUB_CHANNEL_LABEL, BIZ_TYPE_LABEL } from "./finance-types";
import { FinanceSuperviseTab } from "./finance-supervise-tab";
import { FinanceRefundTab } from "./finance-refund-tab";
import { PaymentReviewDialog } from "./payment-review-dialog";
import { InFlightCard } from "./in-flight-card";
import { usePageStateStore, getPageState } from "@/hooks/use-page-state";

const PAGE_KEY = "/finance";

export default function FinancePage() {
  const { mutate } = useMutation();
  const searchParams = useSearchParams();
  // 优先级：URL ?tab= > 持久化状态 > 默认 "payments"（让外部链接 /finance?tab=refunds 能直接定位）
  const [tab, setTab] = useState(() => {
    const urlTab = searchParams.get("tab");
    if (urlTab === "payments" || urlTab === "refunds" || urlTab === "supervise") return urlTab;
    return getPageState(PAGE_KEY, "tab", "payments");
  });
  const { data: payments, total: payTotal, loading: payLoading, fetchData: fetchPayments } = usePaginatedFetch<PaymentRow>();
  const [payPage, setPayPage] = useState(() => getPageState(PAGE_KEY, "payPage", 1));
  const { campusId } = useCampusStore();

  // 筛选
  const [filterBizType, setFilterBizType] = useState<string>(() => getPageState(PAGE_KEY, "filterBizType", "all"));
  const [filterMethod, setFilterMethod] = useState<string>(() => getPageState(PAGE_KEY, "filterMethod", "all"));
  const [filterSubChannel, setFilterSubChannel] = useState<string>(() => getPageState(PAGE_KEY, "filterSubChannel", "all"));
  const [filterReview, setFilterReview] = useState<string>(() => getPageState(PAGE_KEY, "filterReview", "all"));

  const stateRef = useRef({ tab, payPage, filterBizType, filterMethod, filterSubChannel, filterReview });
  stateRef.current = { tab, payPage, filterBizType, filterMethod, filterSubChannel, filterReview };
  useEffect(() => {
    return () => { usePageStateStore.getState().save(PAGE_KEY, stateRef.current); };
  }, []);

  // 审核弹窗：用 ID 派生 payment，保证列表 refetch 后 dialog 内看到的是最新状态
  const [reviewPaymentId, setReviewPaymentId] = useState<string | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const reviewPayment = useMemo(
    () => payments.find((p) => p.id === reviewPaymentId) ?? null,
    [payments, reviewPaymentId],
  );
  // 在途资金看板刷新触发器（财务对账成功后递增 → InFlightCard 重新拉取）
  const [inFlightKey, setInFlightKey] = useState(0);

  const loadPayments = useCallback(() => {
    if (!campusId) return;
    let url = `/api/payments?page=${payPage}&pageSize=20&campusId=${campusId}`;
    if (filterBizType !== "all") url += `&bizType=${filterBizType}`;
    if (filterMethod !== "all") url += `&payMethod=${filterMethod}`;
    if (filterSubChannel !== "all") url += `&subChannel=${filterSubChannel}`;
    if (filterReview !== "all") url += `&reviewStatus=${filterReview}`;
    fetchPayments(url);
  }, [campusId, payPage, filterBizType, filterMethod, filterSubChannel, filterReview, fetchPayments]);

  // 财务对账成功后同步刷新列表 + 在途资金看板
  const onReviewSuccess = useCallback(() => {
    loadPayments();
    setInFlightKey((k) => k + 1);
  }, [loadPayments]);

  useEffect(() => {
    if (tab === "payments") loadPayments();
  }, [tab, loadPayments]);

  // 筛选变化时重置页码
  useEffect(() => { setPayPage(1); }, [filterBizType, filterMethod, filterSubChannel, filterReview]);

  // 级联下拉选择处理
  function handleMethodSelect(method: string, subChannel?: string) {
    setFilterMethod(method);
    setFilterSubChannel(subChannel || "all");
  }

  // 当前支付方式筛选的展示文本
  const methodFilterLabel = filterMethod === "all"
    ? "全部方式"
    : filterSubChannel !== "all"
      ? `${PAY_METHOD_LABEL[filterMethod]}/${SUB_CHANNEL_LABEL[filterSubChannel] || filterSubChannel}`
      : PAY_METHOD_LABEL[filterMethod] || filterMethod;

  async function handleSimulatePay(payment: PaymentRow) {
    if (!confirm(`模拟支付成功：${payment.no}（${formatMoney(payment.price)}）？`)) return;
    const result = await mutate(`/api/payments/${payment.id}`, "POST");
    if (!result) return;
    toast.success("支付成功，课时已生成"); loadPayments();
  }

  function openReview(payment: PaymentRow) {
    setReviewPaymentId(payment.id);
    setReviewOpen(true);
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
          <TabsTrigger value="refunds">退款审批</TabsTrigger>
          <TabsTrigger value="supervise">监管核对</TabsTrigger>
        </TabsList>
        <TabsContent value="payments" className="space-y-4">
          <InFlightCard campusId={campusId} refreshKey={inFlightKey} />
          {/* 筛选栏 */}
          <div className="flex gap-3 items-center">
            <Select value={filterBizType} onValueChange={setFilterBizType}>
              <SelectTrigger className="w-[120px]">
                <SelectValue placeholder="业务类型" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部类型</SelectItem>
                <SelectItem value="order">订单</SelectItem>
                <SelectItem value="deposit">定金</SelectItem>
              </SelectContent>
            </Select>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="w-[160px] justify-between font-normal">
                  {methodFilterLabel}
                  <ChevronDown className="ml-1 h-4 w-4 opacity-50" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuItem onClick={() => handleMethodSelect("all")}>
                  全部方式
                </DropdownMenuItem>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>第三方</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    <DropdownMenuItem onClick={() => handleMethodSelect("offline")}>
                      全部第三方
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => handleMethodSelect("offline", "emergency_qr")}>
                      应急码
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => handleMethodSelect("offline", "pos")}>
                      POS机
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => handleMethodSelect("offline", "yue_prepay")}>
                      粤预付
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => handleMethodSelect("offline", "national_supervise")}>
                      全国监管平台
                    </DropdownMenuItem>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                <DropdownMenuItem onClick={() => handleMethodSelect("wechat")}>
                  微信
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => handleMethodSelect("alipay")}>
                  支付宝
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <Select value={filterReview} onValueChange={setFilterReview}>
              <SelectTrigger className="w-[120px]">
                <SelectValue placeholder="审核状态" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部状态</SelectItem>
                <SelectItem value="1">待审核</SelectItem>
                <SelectItem value="2">已通过</SelectItem>
                <SelectItem value="3">已拒绝</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {payLoading ? (
            <p className="text-center text-muted-foreground py-8">加载中...</p>
          ) : payments.length === 0 ? (
            <div className="text-center py-16">
              <CreditCard className="mx-auto h-12 w-12 text-muted-foreground/50" />
              <p className="mt-4 text-muted-foreground">暂无支付记录</p>
            </div>
          ) : (
            <div className="rounded-lg border overflow-y-auto" style={{ maxHeight: "calc(100vh - 360px)" }}>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>支付单号</TableHead>
                    <TableHead>类型</TableHead>
                    <TableHead>关联业务</TableHead>
                    <TableHead>学生</TableHead>
                    <TableHead className="text-right">金额</TableHead>
                    <TableHead>渠道</TableHead>
                    <TableHead>渠道流水号</TableHead>
                    <TableHead>支付状态</TableHead>
                    <TableHead>对账</TableHead>
                    <TableHead>时间</TableHead>
                    <TableHead className="text-right">操作</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {payments.map((p) => {
                    const st = PAY_STATUS[p.status] || { label: "未知", variant: "outline" as const };
                    const rs = REVIEW_STATUS[p.reviewStatus] || { label: "-", variant: "secondary" as const };
                    const methodLabel = p.payMethod ? PAY_METHOD_LABEL[p.payMethod] || p.payMethod : "-";
                    const channelLabel = p.subChannel ? SUB_CHANNEL_LABEL[p.subChannel] || p.subChannel : "";
                    const bizLabel = BIZ_TYPE_LABEL[p.bizType] || p.bizType;
                    // 关联业务：订单显示订单号，定金显示"定金·学生姓名"
                    const bizRef = p.order ? p.order.no : p.deposit ? `定金·${p.deposit.student.name}` : "-";
                    const studentName = p.order?.student.name || p.deposit?.student.name || "-";
                    return (
                      <TableRow key={p.id}>
                        <TableCell className="font-mono text-xs">{p.no}</TableCell>
                        <TableCell><Badge variant="outline" className="text-xs">{bizLabel}</Badge></TableCell>
                        <TableCell className="font-mono text-xs">{bizRef}</TableCell>
                        <TableCell>{studentName}</TableCell>
                        <TableCell className="text-right font-medium">{formatMoney(p.price)}</TableCell>
                        <TableCell className="text-xs">
                          {methodLabel}{channelLabel ? `/${channelLabel}` : ""}
                        </TableCell>
                        <TableCell className="font-mono text-[10px] max-w-[140px] truncate" title={p.channelOrderNo ?? ""}>
                          {p.channelOrderNo ?? "-"}
                        </TableCell>
                        <TableCell><Badge variant={st.variant}>{st.label}</Badge></TableCell>
                        <TableCell>
                          {p.reviewStatus > 0 && <Badge variant={rs.variant}>{rs.label}</Badge>}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {p.successTime
                            ? new Date(p.successTime).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })
                            : new Date(p.createdAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}
                        </TableCell>
                        <TableCell className="text-right space-x-1">
                          {/* reviewStatus > 0 都允许查看（=1 可对账操作；=2/=3 只读历史） */}
                          {p.reviewStatus > 0 && (
                            <Button variant="ghost" size="sm" className="h-7 text-xs"
                              onClick={() => openReview(p)}>
                              {p.reviewStatus === 1
                                ? (p.payMethod === "offline" ? "审核" : "对账")
                                : "详情"}
                            </Button>
                          )}
                          {/* 无渠道的待支付单 → 模拟支付（开发用） */}
                          {p.status === 0 && !p.payMethod && (
                            <Button variant="ghost" size="sm" className="h-7 text-xs"
                              onClick={() => handleSimulatePay(p)}>
                              模拟支付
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
        <TabsContent value="refunds">
          {campusId && <FinanceRefundTab campusId={campusId} />}
        </TabsContent>
        <TabsContent value="supervise">
          {campusId && <FinanceSuperviseTab campusId={campusId} />}
        </TabsContent>
      </Tabs>

      {/* 审核弹窗 */}
      <PaymentReviewDialog
        open={reviewOpen}
        onOpenChange={setReviewOpen}
        payment={reviewPayment}
        onSuccess={onReviewSuccess}
      />
    </div>
  );
}
