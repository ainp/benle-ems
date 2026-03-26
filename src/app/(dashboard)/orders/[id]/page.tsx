"use client";

import { useEffect, useState, use } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { ArrowLeft, CheckCircle, XCircle, RefreshCw } from "lucide-react";
import { formatMoney } from "@/lib/money";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import { type OrderDetail, STATUS_MAP, APPROVAL_STATUS_MAP } from "./order-detail-types";
import { OrderItemsCard } from "./order-items-card";
import { ResubmitDialog } from "./resubmit-dialog";

export default function OrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const { mutate } = useMutation();
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [resubmitOpen, setResubmitOpen] = useState(false);

  function refreshOrder() {
    fetch(`/api/orders/${id}`)
      .then((r) => r.json())
      .then((j) => { if (j.success) setOrder(j.data); });
  }

  useEffect(() => {
    fetch(`/api/orders/${id}`)
      .then((r) => r.json())
      .then((j) => {
        if (j.success) setOrder(j.data);
      })
      .finally(() => setLoading(false));
  }, [id]);

  async function handleConfirmPayment() {
    if (!confirm("确认已支付？将自动生成课时记录。")) return;
    const result = await mutate(`/api/orders/${id}/confirm-payment`, "POST");
    if (result) {
      toast.success("支付确认成功");
      // 刷新数据
      const res = await fetch(`/api/orders/${id}`);
      const json = await res.json();
      if (json.success) setOrder(json.data);
    } else {
      toast.error("操作失败");
    }
  }

  async function handleCancel() {
    if (!confirm("确定取消此订单吗？")) return;
    const result = await mutate(`/api/orders/${id}`, "PUT", { _action: "cancel" });
    if (result) {
      toast.success("订单已取消");
      const res = await fetch(`/api/orders/${id}`);
      const json = await res.json();
      if (json.success) setOrder(json.data);
    } else {
      toast.error("取消失败");
    }
  }

  if (loading) return <p className="text-center py-8 text-muted-foreground">加载中...</p>;
  if (!order) return <p className="text-center py-8 text-muted-foreground">订单不存在</p>;

  const st = STATUS_MAP[order.status] || { label: "未知", variant: "outline" as const };

  return (
    <div className="space-y-4 max-w-4xl">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" onClick={() => router.back()}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div>
            <h1 className="text-2xl font-semibold">订单详情</h1>
            <p className="text-sm text-muted-foreground font-mono">{order.no}</p>
          </div>
          <Badge variant={st.variant} className="ml-2">{st.label}</Badge>
          {order.approvalStatus > 0 && (() => {
            const as = APPROVAL_STATUS_MAP[order.approvalStatus] || { label: "未知", variant: "outline" as const };
            return <Badge variant={as.variant} className="ml-1">{as.label}</Badge>;
          })()}
        </div>
        {order.status === 0 && (
          <div className="flex gap-2 items-center">
            {order.approvalStatus === 1 && (
              <Badge variant="outline" className="text-amber-600 border-amber-300">等待审批通过后可操作</Badge>
            )}
            {order.approvalStatus === 3 && (
              <>
                <Badge variant="destructive">审批已拒绝</Badge>
                <Button variant="outline" size="sm" onClick={() => setResubmitOpen(true)}>
                  <RefreshCw className="mr-2 h-4 w-4" />编辑重提交
                </Button>
              </>
            )}
            {(order.approvalStatus === 0 || order.approvalStatus === 2) && (
              <>
                <Button variant="outline" onClick={handleCancel}>
                  <XCircle className="mr-2 h-4 w-4" />取消订单
                </Button>
                <Button onClick={handleConfirmPayment}>
                  <CheckCircle className="mr-2 h-4 w-4" />确认支付
                </Button>
              </>
            )}
          </div>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        {/* 基础信息 */}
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
            {order.approval && (
              <>
                <Separator className="my-1" />
                <div className="flex justify-between">
                  <span className="text-muted-foreground">审批人</span>
                  <span>{order.approval.approverUser?.nickname || "待分配"}</span>
                </div>
                {order.approval.approverComment && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">审批意见</span>
                    <span>{order.approval.approverComment}</span>
                  </div>
                )}
                {order.approval.approvedAt && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">审批时间</span>
                    <span>{new Date(order.approval.approvedAt).toLocaleString("zh-CN")}</span>
                  </div>
                )}
              </>
            )}
            {order.orderDiscounts.length > 0 && (
              <>
                <Separator className="my-1" />
                <p className="text-xs font-medium text-muted-foreground">使用的优惠政策</p>
                {order.orderDiscounts.map((od) => (
                  <div key={od.id} className="flex justify-between">
                    <span className="text-muted-foreground">{od.discountPolicy.name}</span>
                    <span className="text-green-600">-{formatMoney(od.discountAmount)}</span>
                  </div>
                ))}
              </>
            )}
          </CardContent>
        </Card>

        {/* 价格摘要 */}
        <Card>
          <CardHeader><CardTitle className="text-base">价格摘要</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">商品总价</span>
              <span>{formatMoney(order.totalPrice)}</span>
            </div>
            {order.discountPrice > 0 && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">优惠减免</span>
                <span className="text-green-600">-{formatMoney(order.discountPrice)}</span>
              </div>
            )}
            {order.adjustPrice !== 0 && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">调价</span>
                <span>{order.adjustPrice < 0 ? "-" : "+"}{formatMoney(Math.abs(order.adjustPrice))}</span>
              </div>
            )}
            {order.walletPrice > 0 && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">钱包抵扣</span>
                <span className="text-green-600">-{formatMoney(order.walletPrice)}</span>
              </div>
            )}
            <Separator />
            <div className="flex justify-between font-medium text-base">
              <span>实付金额</span>
              <span>{formatMoney(order.payPrice)}</span>
            </div>
          </CardContent>
        </Card>

        {/* 课时账户 */}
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
      </div>

      <OrderItemsCard items={order.items} discountLogs={order.discountLogs} />

      {/* 审批拒绝后编辑重提交对话框 */}
      {order.approvalStatus === 3 && (
        <ResubmitDialog
          open={resubmitOpen}
          onOpenChange={setResubmitOpen}
          order={order}
          onSuccess={refreshOrder}
        />
      )}
    </div>
  );
}
