"use client";

import { useEffect, useState, use } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { ArrowLeft, CheckCircle, XCircle, RefreshCw, Hourglass, Wallet } from "lucide-react";
import { formatMoney } from "@/lib/money";
import { type OrderDetail, STATUS_MAP, APPROVAL_STATUS_MAP, REVIEW_STATUS_MAP, PAY_METHOD_MAP, SUB_CHANNEL_MAP } from "./order-detail-types";
import { OrderItemsCard } from "./order-items-card";
import { AgreementListCard } from "./agreement-list-card";
import { ResubmitDialog } from "./resubmit-dialog";
import { PaymentDialog } from "@/components/payment-dialog";
import { DepartedUserCell } from "@/components/departed-user-cell";
import { CancelOrderDialog } from "../cancel-order-dialog";
import { CancelLogCard } from "./cancel-log-card";
import { OrderRefundDialog } from "./order-refund-dialog";
import { useAuth } from "@/hooks/use-auth";
import { sortPeriodsByTimeline } from "@/lib/season";

export default function OrderDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const searchParams = useSearchParams();
  const { can } = useAuth();
  const canAccessFinance = can("finance:read");
  const [order, setOrder] = useState<OrderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [resubmitOpen, setResubmitOpen] = useState(false);
  const [paymentOpen, setPaymentOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [orderRefundOpen, setOrderRefundOpen] = useState(false);

  function refreshOrder() {
    fetch(`/api/orders/${id}`)
      .then(async (r) => ({ status: r.status, json: await r.json() }))
      .then(({ status, json }) => {
        if (status === 200 && json.success) {
          setOrder(json.data);
          setLoadError(null);
        } else if (status === 404) {
          setOrder(null);
          setLoadError(null);
        } else {
          setLoadError(json.error?.message || `加载失败 (HTTP ${status})`);
        }
      });
  }

  useEffect(() => {
    fetch(`/api/orders/${id}`)
      .then(async (r) => ({ status: r.status, json: await r.json() }))
      .then(({ status, json }) => {
        if (status === 200 && json.success) {
          setOrder(json.data);
          setLoadError(null);
          // 新建订单后自动弹出支付弹窗
          if (searchParams.get("pay") === "1" && json.data.status === 0 && !json.data.payment) {
            setPaymentOpen(true);
            // 清除 URL 参数，避免刷新后重复弹出
            router.replace(`/orders/${id}`, { scroll: false });
          }
        } else if (status === 404) {
          setOrder(null);
          setLoadError(null);
        } else {
          setLoadError(json.error?.message || `加载失败 (HTTP ${status})`);
        }
      })
      .catch((e) => setLoadError(e instanceof Error ? e.message : "网络错误"))
      .finally(() => setLoading(false));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  function handleCancel() {
    setCancelOpen(true);
  }

  if (loading) return <p className="text-center py-8 text-muted-foreground">加载中...</p>;
  if (loadError) return <p className="text-center py-8 text-destructive">加载失败：{loadError}</p>;
  if (!order) return <p className="text-center py-8 text-muted-foreground">订单不存在</p>;

  const st = STATUS_MAP[order.status] || { label: "未知", variant: "outline" as const };

  // 退费派生标签：区分整单退/按期退、部分退 X/Y
  const allPeriods = order.items.flatMap((it) => it.periods ?? []);
  const refundedPeriodCount = allPeriods.filter((p) => p.refundedAt).length;
  const totalPeriodCount = allPeriods.length;
  const isPartialRefund = order.status === 10 && refundedPeriodCount > 0 && refundedPeriodCount < totalPeriodCount;
  const isOrderFullRefund = order.payment?.refunds.some((r) => r.refundType === 3 && r.approvalStatus === 1) ?? false;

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
          <Badge
            variant={order.businessType === "renew" ? "default" : "outline"}
            className="ml-1"
            title={order.businessTypeOverride
              ? `销售手动覆盖为「${order.businessType === "renew" ? "续费" : "招新"}」\n原因：${order.businessTypeOverrideReason ?? "-"}`
              : "系统自动判定"}
          >
            {order.businessType === "renew" ? "续费" : "招新"}
            {order.businessTypeOverride && <span className="ml-1">⚠️</span>}
          </Badge>
          {order.status === 40 && (
            <Badge variant="outline" className="ml-1 text-destructive border-destructive/40">
              {isOrderFullRefund ? "整单退" : "按期退（全）"}
            </Badge>
          )}
          {isPartialRefund && (
            <Badge variant="outline" className="ml-1 text-amber-700 border-amber-400">
              部分退费 {refundedPeriodCount}/{totalPeriodCount}
            </Badge>
          )}
          {order.approvalStatus > 0 && (() => {
            const as = APPROVAL_STATUS_MAP[order.approvalStatus] || { label: "未知", variant: "outline" as const };
            return <Badge variant={as.variant} className="ml-1">{as.label}</Badge>;
          })()}
          {order.payment && order.payment.reviewStatus === 1 && (
            <Badge variant="outline" className="ml-1 text-amber-600 border-amber-300">
              {order.payment.payMethod === "offline" ? "凭证待审核" : "待对账"}
            </Badge>
          )}
          {order.payment && order.payment.reviewStatus === 3 && (
            <Badge variant="destructive" className="ml-1">
              {order.payment.payMethod === "offline" ? "凭证被拒" : "对账异常"}
            </Badge>
          )}
        </div>
        {order.status === 0 && (
          <div className="flex gap-2 items-center">
            <Button variant="outline" onClick={handleCancel}>
              <XCircle className="mr-2 h-4 w-4" />取消订单
            </Button>
            {/* 审批被拒（approvalStatus=3）→ 必须先「编辑重提交」或「取消订单」，禁止直接付款 */}
            {order.approvalStatus !== 3 && (
              <Button onClick={() => setPaymentOpen(true)}>
                <CheckCircle className="mr-2 h-4 w-4" />
                {order.payment?.reviewStatus === 3 ? "重新提交凭证" : "去支付"}
              </Button>
            )}
            {order.approvalStatus === 3 && (
              <Button onClick={() => setResubmitOpen(true)}>
                <RefreshCw className="mr-2 h-4 w-4" />编辑重提交
              </Button>
            )}
          </div>
        )}
        {order.status === 5 && (
          <div className="flex gap-2 items-center">
            <Button
              variant="outline"
              disabled
              title={
                canAccessFinance
                  ? (order.approvalStatus === 3
                      ? "审批被拒+客户已扣款，请到「财务管理 / 退款审批」处理退款工单"
                      : order.payment?.payMethod === "offline"
                        ? "凭证待对账中，请到财务页将凭证「拒绝（作废）」后再取消"
                        : "已通过渠道方收款，无法直接取消，请走退款流程")
                  : "订单凭证待财务对账，如需作废请联系校区管理员/财务"
              }
            >
              <XCircle className="mr-2 h-4 w-4" />取消订单
            </Button>
            {canAccessFinance && (
              <Button
                variant="default"
                onClick={() =>
                  router.push(order.approvalStatus === 3 ? "/finance?tab=refunds" : "/finance")
                }
              >
                <Wallet className="mr-2 h-4 w-4" />
                {order.approvalStatus === 3
                  ? "前往退款审批"
                  : order.payment?.reviewStatus === 3
                    ? "前往对账异常处理"
                    : "前往财务对账"}
              </Button>
            )}
          </div>
        )}
      </div>

      {/* status=5 顶部 banner — 区分「正常待对账」与「审批被拒死锁」 */}
      {order.status === 5 && order.approvalStatus === 3 && (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 flex items-start gap-2 text-sm">
          <XCircle className="h-4 w-4 text-destructive mt-0.5 shrink-0" />
          <div className="space-y-1">
            <p className="font-medium text-destructive">审批被拒 + 客户已扣款（{PAY_METHOD_MAP[order.payment?.payMethod || ""] || "支付方式未知"}）</p>
            <p className="text-destructive/90">
              销售提交的优惠政策被审批人拒绝，但客户已完成扫码支付（钱在渠道方）。系统已自动生成「审批拒退」退款工单。
              {canAccessFinance
                ? "请财务到「财务管理 / 退款审批」处理：先到商户后台原路退款，再点「通过」让订单自动作废。"
                : "请联系财务到「财务管理 / 退款审批」处理。"}
            </p>
          </div>
        </div>
      )}
      {order.status === 5 && order.approvalStatus !== 3 && order.payment?.reviewStatus === 3 && (
        <div className="rounded-md border border-destructive/40 bg-destructive/5 p-3 flex items-start gap-2 text-sm">
          <XCircle className="h-4 w-4 text-destructive mt-0.5 shrink-0" />
          <div className="space-y-1">
            <p className="font-medium text-destructive">对账异常（{PAY_METHOD_MAP[order.payment?.payMethod || ""] || "支付方式未知"}）</p>
            <p className="text-destructive/90">
              财务核对发现渠道方与公司银行账户金额不一致或未到账。请到{order.payment?.payMethod === "wechat" ? "微信" : order.payment?.payMethod === "alipay" ? "支付宝" : "渠道方"}商户后台核实实际到账情况，然后到「财务管理 / 对账」打开该支付单选择处理方式：
              <span className="block mt-1 pl-3 space-y-0.5">
                <span className="block">· <span className="font-medium">重新对账通过</span>：财务先前误判，钱其实已到账</span>
                <span className="block">· <span className="font-medium">金额不符退款</span>：到账金额对不上订单价 → 全额退还客户</span>
                <span className="block">· <span className="font-medium">确认丢账并关闭</span>：渠道方退回，公司没收到钱 → 关单 + 回滚课时</span>
              </span>
            </p>
          </div>
        </div>
      )}
      {order.status === 5 && order.approvalStatus !== 3 && order.payment?.reviewStatus !== 3 && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-3 flex items-start gap-2 text-sm">
          <Hourglass className="h-4 w-4 text-amber-600 mt-0.5 shrink-0" />
          <div className="space-y-1">
            <p className="font-medium text-amber-900">已支付待对账（{PAY_METHOD_MAP[order.payment?.payMethod || ""] || "支付方式未知"}）</p>
            <p className="text-amber-800">
              客户已完成支付，等待财务核对到账（{order.payment?.payMethod === "offline" ? "凭证审核 + " : ""}T+1 结算到公司银行账户）。
              {canAccessFinance
                ? (order.payment?.payMethod === "offline"
                    ? "如需作废，请到财务页将凭证「拒绝」后订单会回退到「待支付」。"
                    : "如需退款，请待财务对账通过后走退款流程；不可直接取消订单（钱已在渠道方）。")
                : "如需作废订单或退款，请联系校区管理员或财务处理。"}
            </p>
          </div>
        </div>
      )}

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
              <span><DepartedUserCell user={order.seller} /></span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">创建时间</span>
              <span>{new Date(order.createdAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}</span>
            </div>
            {order.payTime && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">支付时间</span>
                <span>{new Date(order.payTime).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}</span>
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
                    <span>{new Date(order.approval.approvedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}</span>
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

        {/* 支付信息 / 课时账户 */}
        {order.payment ? (
          <Card>
            <CardHeader><CardTitle className="text-base">支付信息</CardTitle></CardHeader>
            <CardContent className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">支付方式</span>
                <span>{PAY_METHOD_MAP[order.payment.payMethod || ""] || "未知"}</span>
              </div>
              {order.payment.subChannel && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">子渠道</span>
                  <span>{SUB_CHANNEL_MAP[order.payment.subChannel] || order.payment.subChannel}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-muted-foreground">审核状态</span>
                <span>
                  {(() => {
                    const rs = REVIEW_STATUS_MAP[order.payment!.reviewStatus];
                    return rs ? (
                      <Badge variant={rs.variant} className="text-xs">{rs.label}</Badge>
                    ) : "-";
                  })()}
                </span>
              </div>
              {order.payment.reviewComment && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">审核意见</span>
                  <span>{order.payment.reviewComment}</span>
                </div>
              )}
              {order.payment.reviewer && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">审核人</span>
                  <span>{order.payment.reviewer.nickname}</span>
                </div>
              )}
              {order.payment.proofImages && (order.payment.proofImages as string[]).length > 0 && (
                <>
                  <Separator className="my-1" />
                  <p className="text-xs font-medium text-muted-foreground">支付凭证</p>
                  <div className="grid grid-cols-4 gap-1">
                    {(order.payment.proofImages as string[]).map((url, i) => (
                      <img key={i} src={url} alt={`凭证${i + 1}`} className="rounded border object-cover aspect-square" />
                    ))}
                  </div>
                </>
              )}
              {order.classHours.length > 0 && (
                <>
                  <Separator className="my-1" />
                  <p className="text-xs font-medium text-muted-foreground">课时账户</p>
                  {order.classHours.map((ch) => (
                    <div key={ch.id} className="rounded-md bg-muted/50 px-3 py-2">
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
                </>
              )}
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader><CardTitle className="text-base">课时账户</CardTitle></CardHeader>
            <CardContent>
              {order.classHours.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  无课时记录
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
        )}
      </div>

      <OrderItemsCard
        items={order.items}
        discountLogs={order.discountLogs}
        onChanged={refreshOrder}
        orderStatus={order.status}
        hasPendingOrderRefund={order.hasPendingOrderRefund}
        pendingPeriodRefundIds={order.pendingPeriodRefundIds}
        showOrderRefundButton={
          order.status === 10 &&
          !order.hasPendingOrderRefund &&
          order.items.some((it) => (it.periods?.length ?? 0) >= 2)
        }
        onRequestOrderRefund={() => setOrderRefundOpen(true)}
      />

      {order.refunds && order.refunds.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">退款记录</CardTitle></CardHeader>
          <CardContent className="space-y-2 text-sm">
            {order.refunds.map((r) => {
              const st = r.approvalStatus === 0
                ? { label: "待审批", variant: "secondary" as const }
                : r.approvalStatus === 1
                  ? { label: "已通过", variant: "default" as const }
                  : { label: "已拒绝", variant: "destructive" as const };
              return (
                <div key={r.id} className="rounded-md border p-3 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs">{r.no}</span>
                    <Badge variant={st.variant}>{st.label}</Badge>
                  </div>
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>课程：{r.course?.name || "-"}</span>
                    <span>申请人：{r.operator?.nickname || "-"}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground text-xs">本订单涉及</span>
                    <span>
                      {r.periodsInOrder} 节 / {formatMoney(r.amountInOrder)}
                      <span className="text-muted-foreground text-xs ml-2">
                        （整笔退 {r.refundPeriods} 节 / {formatMoney(r.refundPrice)}）
                      </span>
                    </span>
                  </div>
                  {r.reason && <div className="text-xs text-muted-foreground">原因：{r.reason}</div>}
                  <div className="text-xs text-muted-foreground">
                    申请：{new Date(r.createdAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}
                    {r.approvedAt && `　审批：${new Date(r.approvedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}（${r.approver?.nickname || "-"}）`}
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* 取消记录 — 仅当订单已取消时展示 */}
      {order.status === 30 && order.cancelledAt && (
        <CancelLogCard order={order} onUndone={refreshOrder} />
      )}

      {/* 合同区域 — 任何已提交订单都可签署/查看合同（排除已取消 + 仅含真实课程项的订单；转期补差订单为零课时项，无需合同） */}
      {order.status !== 30 && order.items.some((i) => i.courseId) && (() => {
        // 计算订单内 period.id → 时间线排序后的展示序号（与 order-items-card 一致）
        const periodIdToDisplaySeq: Record<string, number> = {};
        let next = 1;
        for (const it of order.items) {
          for (const p of sortPeriodsByTimeline(it.periods ?? [])) {
            periodIdToDisplaySeq[p.id] = next++;
          }
        }
        return (
          <AgreementListCard
            orderId={order.id}
            agreements={order.agreements ?? []}
            periodIdToDisplaySeq={periodIdToDisplaySeq}
            onRefresh={refreshOrder}
          />
        );
      })()}

      {/* 转期补差订单：合同引导信息卡（不在此签合同，引导回原订单） */}
      {order.sourceTransfer && (() => {
        const SEASON: Record<string, string> = { spring: "春", summer: "暑", autumn: "秋", winter: "寒" };
        const t = order.sourceTransfer;
        const delta = t.priceDeltaCents ?? 0;
        return (
          <Card className="border-info-foreground/20 bg-info/50">
            <CardHeader>
              <CardTitle className="text-base flex items-center gap-2">
                🔄 关于合同
              </CardTitle>
            </CardHeader>
            <CardContent className="text-sm space-y-2.5">
              <p>这是 <strong>转期补差订单</strong>，无独立合同。</p>
              <div className="rounded-md bg-background border px-3 py-2 text-xs space-y-1">
                <div>关联原订单：
                  <Button variant="link" className="px-1 h-auto py-0 text-xs" onClick={() => router.push(`/orders/${t.sourceOrderId}`)}>
                    {t.sourceOrderNo}
                  </Button>
                </div>
                <div>转期方向：第 {t.sourcePeriodSeqNo} 期 {t.fromSeasonYear}{SEASON[t.fromSeason]} → {t.toSeasonYear}{SEASON[t.toSeason]}</div>
                <div>差价金额：{delta >= 0 ? "+" : ""}{formatMoney(delta)}</div>
                <div>当前转期状态：<Badge variant="outline" className="text-[10px]">{t.status === "pending" ? "待生效（等支付+对账）" : t.status === "active" ? "已生效" : "已撤销"}</Badge></div>
              </div>
              <div className="text-xs text-muted-foreground space-y-1">
                <p className="font-medium text-foreground">合同流程说明：</p>
                <ol className="list-decimal pl-5 space-y-0.5">
                  <li>客户支付补差金额 {formatMoney(delta)} → 财务对账通过</li>
                  <li>系统自动激活转期，原订单第 {t.sourcePeriodSeqNo} 期变为 {t.toSeasonYear}{SEASON[t.toSeason]}</li>
                  <li>原合同作废，新合同生成（金额 = 原期实付 + 差价）</li>
                  <li>家长已签过原合同 → 新合同自动复用签字（无需重签）</li>
                  <li>家长未签过原合同 → 在原订单完成签字</li>
                </ol>
              </div>
            </CardContent>
          </Card>
        );
      })()}

      {/* 审批拒绝后编辑重提交对话框 */}
      {order.approvalStatus === 3 && (
        <ResubmitDialog
          open={resubmitOpen}
          onOpenChange={setResubmitOpen}
          order={order}
          onSuccess={refreshOrder}
        />
      )}

      {/* 支付方式选择弹窗 — 始终渲染，通过 open 控制显隐，
          让 Radix Dialog 正常管理关闭生命周期（focus trap 清理等）。
          PaymentDialog 内部已用 container={portalContainer} 避免 KeepAlive portal 问题 */}
      <PaymentDialog
        open={paymentOpen}
        onOpenChange={setPaymentOpen}
        bizType="order"
        bizId={order.id}
        amount={order.payPrice}
        campusId={order.campus.id}
        onSuccess={refreshOrder}
      />

      <CancelOrderDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        orderId={order.id}
        orderNo={order.no}
        onSuccess={refreshOrder}
      />

      <OrderRefundDialog
        open={orderRefundOpen}
        onOpenChange={setOrderRefundOpen}
        orderId={order.id}
        orderNo={order.no}
        onSuccess={refreshOrder}
      />
    </div>
  );
}
