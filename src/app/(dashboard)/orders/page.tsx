"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Plus, Search, Eye, ShoppingCart, XCircle } from "lucide-react";
import { usePaginatedFetch } from "@/hooks/use-fetch";
import { useCampusStore } from "@/hooks/use-campus";
import { formatMoney } from "@/lib/money";
import { toast } from "sonner";
import { usePageStateStore, getPageState } from "@/hooks/use-page-state";
import { CancelOrderDialog } from "./cancel-order-dialog";
import { EmptyState } from "@/components/ui/empty-state";

interface OrderRow {
  id: string; no: string; status: number; approvalStatus: number; totalPrice: number; discountPrice: number;
  payPrice: number; createdAt: string; payTime: string | null;
  student: { id: string; name: string }; campus: { id: string; name: string };
  seller: { id: string; nickname: string } | null;
  items: {
    id: string; courseName: string; skuName: string | null; period: number;
    originalPrice: number; payPrice: number;
    periods: { id: string; refundedAt: string | null }[];
  }[];
  payment: {
    id: string; status: number; reviewStatus: number; payMethod: string | null;
    refunds: { refundType: number; approvalStatus: number }[];
  } | null;
  _count: { agreements: number };
}

const STATUS_MAP: Record<number, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  0: { label: "待支付", variant: "outline" },
  5: { label: "已支付待对账", variant: "secondary" },
  10: { label: "已对账", variant: "default" },
  20: { label: "已完成", variant: "secondary" },
  30: { label: "已取消", variant: "destructive" },
  40: { label: "已退费", variant: "destructive" },
};

const PAGE_KEY = "/orders";

export default function OrdersPage() {
  const router = useRouter();
  const { data: orders, total, loading, fetchData } = usePaginatedFetch<OrderRow>();
  const { campusId } = useCampusStore();
  const [page, setPage] = useState(() => getPageState(PAGE_KEY, "page", 1));
  const [keyword, setKeyword] = useState(() => getPageState(PAGE_KEY, "keyword", ""));
  const [statusFilter, setStatusFilter] = useState(() => getPageState(PAGE_KEY, "statusFilter", "all"));

  const stateRef = useRef({ page, keyword, statusFilter });
  stateRef.current = { page, keyword, statusFilter };
  useEffect(() => {
    return () => { usePageStateStore.getState().save(PAGE_KEY, stateRef.current); };
  }, []);

  const [cancelTarget, setCancelTarget] = useState<OrderRow | null>(null);

  const loadOrders = useCallback(() => {
    if (!campusId) return;
    const params = new URLSearchParams({ page: String(page), pageSize: "20", campusId });
    if (keyword) params.set("keyword", keyword);
    if (statusFilter !== "all") params.set("status", statusFilter);
    fetchData(`/api/orders?${params}`);
  }, [campusId, page, keyword, statusFilter, fetchData]);

  useEffect(() => { loadOrders(); }, [loadOrders]);

  function handleCancelOrder(order: OrderRow) {
    setCancelTarget(order);
  }

  const totalPages = Math.ceil(total / 20);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">订单管理</h1>
          <p className="mt-1 text-sm text-muted-foreground">管理订单、合同和报名记录</p>
        </div>
        <Button onClick={() => router.push("/orders/create")}><Plus className="mr-2 h-4 w-4" />新建订单</Button>
      </div>
      <div className="flex items-center gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input placeholder="搜索订单号/学生名..."  value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && loadOrders()}
            className="pl-9" />
        </div>
        <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setPage(1); }}>
          <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部状态</SelectItem>
            <SelectItem value="0">待支付</SelectItem>
            <SelectItem value="5">已支付待对账</SelectItem>
            <SelectItem value="10">已对账</SelectItem>
            <SelectItem value="20">已完成</SelectItem>
            <SelectItem value="30">已取消</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {loading && orders.length === 0 ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : !loading && orders.length === 0 ? (
        keyword || statusFilter !== "all" ? (
          <EmptyState icon={Search} title="没有匹配的订单" description="换个搜索词或调整状态筛选试试" />
        ) : (
          <EmptyState
            icon={ShoppingCart}
            title="暂无订单"
            description="本校区还没有订单，去创建第一笔报名订单吧"
            action={
              <Button onClick={() => router.push("/orders/create")}>
                <Plus className="mr-2 h-4 w-4" />新建订单
              </Button>
            }
          />
        )
      ) : (
        <div className="rounded-md border overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>订单号</TableHead>
                <TableHead>学生</TableHead>
                <TableHead>课程</TableHead>
                <TableHead className="text-right">原价</TableHead>
                <TableHead className="text-right">实付</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>创建时间</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {orders.map((order) => {
                const st = STATUS_MAP[order.status] || { label: "未知", variant: "outline" as const };
                // 退费派生标签
                const allPeriods = order.items.flatMap((it) => it.periods);
                const refundedCount = allPeriods.filter((p) => p.refundedAt).length;
                const totalPeriods = allPeriods.length;
                const isPartialRefund = order.status === 10 && refundedCount > 0 && refundedCount < totalPeriods;
                const isOrderFullRefund = order.payment?.refunds.some((r) => r.refundType === 3 && r.approvalStatus === 1);
                return (
                  <TableRow key={order.id}>
                    <TableCell className="font-mono text-xs">{order.no}</TableCell>
                    <TableCell>{order.student.name}</TableCell>
                    <TableCell>
                      <div className="space-y-0.5">
                        {order.items.map((item) => (
                          <div key={item.id} className="text-xs">
                            {item.courseName}
                            <span className="text-muted-foreground ml-1">
                              {item.period}课时
                            </span>
                          </div>
                        ))}
                      </div>
                    </TableCell>
                    <TableCell className="text-right">{formatMoney(order.totalPrice)}</TableCell>
                    <TableCell className="text-right font-medium">{formatMoney(order.payPrice)}</TableCell>
                    <TableCell>
                      <div className="flex gap-1 flex-wrap">
                        <Badge variant={st.variant}>{st.label}</Badge>
                        {order.status === 40 && (
                          <Badge variant="outline" className="text-[10px] text-destructive border-destructive/40">
                            {isOrderFullRefund ? "整单退" : "按期退（全）"}
                          </Badge>
                        )}
                        {isPartialRefund && (
                          <Badge variant="outline" className="text-[10px] text-amber-700 border-amber-400">
                            部分退费 {refundedCount}/{totalPeriods}
                          </Badge>
                        )}
                        {order.approvalStatus === 1 && <Badge variant="outline" className="text-amber-600 border-amber-300 text-[10px]">待审批</Badge>}
                        {order.approvalStatus === 2 && <Badge variant="default" className="text-[10px]">已通过</Badge>}
                        {order.approvalStatus === 3 && <Badge variant="destructive" className="text-[10px]">审批拒绝</Badge>}
                        {order.payment?.reviewStatus === 1 && (
                          <Badge variant="outline" className="text-amber-600 border-amber-300 text-[10px]">
                            {order.payment.payMethod === "offline" ? "凭证待审核" : "待对账"}
                          </Badge>
                        )}
                        {order.payment?.reviewStatus === 3 && (
                          <Badge variant="destructive" className="text-[10px]">
                            {order.payment.payMethod === "offline" ? "凭证被拒" : "对账异常"}
                          </Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {new Date(order.createdAt).toLocaleDateString("zh-CN")}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" size="icon" className="h-7 w-7"
                          onMouseEnter={() => router.prefetch(`/orders/${order.id}`)}
                          onClick={() => router.push(`/orders/${order.id}`)}>
                          <Eye className="h-3.5 w-3.5" />
                        </Button>
                        {order.status === 0 && (order.approvalStatus === 0 || order.approvalStatus === 2) && (
                          <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive"
                            onClick={() => handleCancelOrder(order)} title="取消订单">
                            <XCircle className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {total > 0 && (
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">共 {total} 个订单</p>
          {totalPages > 1 && (
            <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}>上一页</Button>
              <span className="flex items-center text-sm text-muted-foreground">
                {page} / {totalPages}
              </span>
              <Button variant="outline" size="sm" disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}>下一页</Button>
            </div>
          )}
        </div>
      )}

      {cancelTarget && (
        <CancelOrderDialog
          open={!!cancelTarget}
          onOpenChange={(o) => { if (!o) setCancelTarget(null); }}
          orderId={cancelTarget.id}
          orderNo={cancelTarget.no}
          onSuccess={() => { setCancelTarget(null); loadOrders(); }}
        />
      )}
    </div>
  );
}
