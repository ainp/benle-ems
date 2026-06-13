"use client";

import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Separator } from "@/components/ui/separator";
import { RotateCcw } from "lucide-react";
import { usePaginatedFetch } from "@/hooks/use-fetch";
import { formatMoney } from "@/lib/money";
import { toast } from "sonner";
import { SEASON_LABELS, type SeasonCode } from "@/lib/season";

type ClassHourPlanItem = {
  classHourId: string;
  periods: number;
  unitPrice: number;
  amount: number;
};

type PeriodPlanItem = {
  orderItemPeriodId: string;
  seqNo: number;
  periodHours: number;
  tuition: number;
  textbookPaid: number;
  amount: number;
};

type OrderRefundPerPeriod = {
  orderItemPeriodId: string;
  seqNo: number;
  season: string | null;
  seasonYear: number | null;
  periodHours: number;
  consumedHours: number;
  remainsHours: number;
  textbookRevenueRecognized: boolean;
  theoreticalTuition: number;
  theoreticalTextbook: number;
  theoreticalSubtotal: number;
};

type OrderRefundPlan = {
  mode: "order";
  orderId: string;
  orderNo: string;
  perPeriod: OrderRefundPerPeriod[];
  totalRemainsHours: number;
  theoreticalTotal: number;
  actualTotal: number;
  difference: number;
  differenceReason?: string;
  comment?: string;
};

type ApprovalRejectedRefundPlan = {
  mode: "approval_rejected";
  orderId: string;
  orderNo: string;
  paymentId: string;
  payMethod: string;
  channelOrderNo: string | null;
  approverComment: string;
};

type ReconcileMismatchRefundPlan = {
  mode: "reconcile_mismatch";
  orderId: string;
  orderNo: string;
  paymentId: string;
  payMethod: string;
  channelOrderNo: string | null;
  orderPrice: number; // 订单应付金额（分）
  actualAmount: number; // 实际到账金额（分）
  delta: number; // 差额 = 应付 - 实到（>0 少收，<0 多收）
  reviewComment: string;
};

type ClassHourRefundRow = {
  id: string;
  no: string;
  refundType: number;
  refundPeriods: number | null;
  refundPrice: number;
  reason: string | null;
  approvalStatus: number;
  approveComment: string | null;
  createdAt: string;
  approvedAt: string | null;
  plan: ClassHourPlanItem[] | PeriodPlanItem[] | OrderRefundPlan | ApprovalRejectedRefundPlan | ReconcileMismatchRefundPlan | null;
  student: { id: string; name: string } | null;
  course: { id: string; name: string } | null;
  campus: { id: string; name: string } | null;
  operator: { id: string; nickname: string } | null;
  approver: { id: string; nickname: string } | null;
};

function isOrderPlan(plan: ClassHourRefundRow["plan"]): plan is OrderRefundPlan {
  return !!plan && !Array.isArray(plan) && (plan as { mode?: string }).mode === "order";
}

function isApprovalRejectedPlan(
  plan: ClassHourRefundRow["plan"],
): plan is ApprovalRejectedRefundPlan {
  return !!plan && !Array.isArray(plan) && (plan as { mode?: string }).mode === "approval_rejected";
}

function isReconcileMismatchPlan(
  plan: ClassHourRefundRow["plan"],
): plan is ReconcileMismatchRefundPlan {
  return !!plan && !Array.isArray(plan) && (plan as { mode?: string }).mode === "reconcile_mismatch";
}

function isPeriodPlan(
  plan: ClassHourRefundRow["plan"],
): plan is PeriodPlanItem[] {
  return Array.isArray(plan) && plan.length > 0 && "orderItemPeriodId" in plan[0];
}

const PAY_METHOD_LABELS: Record<string, string> = {
  wechat: "微信支付",
  alipay: "支付宝",
  offline: "第三方/线下",
};

const APPROVAL_STATUS: Record<number, { label: string; variant: "outline" | "default" | "secondary" | "destructive" }> = {
  0: { label: "待审批", variant: "secondary" },
  1: { label: "已通过", variant: "default" },
  2: { label: "已拒绝", variant: "destructive" },
};

export function FinanceRefundTab({ campusId }: { campusId: string }) {
  const { data, total, loading, fetchData } =
    usePaginatedFetch<ClassHourRefundRow>();
  const [page, setPage] = useState(1);
  const [filterStatus, setFilterStatus] = useState<string>("all");

  const [target, setTarget] = useState<ClassHourRefundRow | null>(null);
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(() => {
    let url = `/api/refunds/class-hour?campusId=${campusId}&page=${page}&pageSize=20`;
    if (filterStatus !== "all") url += `&approvalStatus=${filterStatus}`;
    fetchData(url);
  }, [campusId, page, filterStatus, fetchData]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { setPage(1); }, [filterStatus]);

  async function handleAction(action: "approve" | "reject") {
    if (!target) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/refunds/${target.id}?action=${action}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ comment: comment || undefined }),
      });
      const j = await res.json();
      if (!j.success) {
        toast.error(j.error?.message || "操作失败");
        return;
      }
      toast.success(action === "approve" ? "已通过并执行退款" : "已拒绝");
      setTarget(null);
      setComment("");
      load();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex gap-3 items-center">
        <Select value={filterStatus} onValueChange={setFilterStatus}>
          <SelectTrigger className="w-[140px]">
            <SelectValue placeholder="审批状态" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部状态</SelectItem>
            <SelectItem value="0">待审批</SelectItem>
            <SelectItem value="1">已通过</SelectItem>
            <SelectItem value="2">已拒绝</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : data.length === 0 ? (
        <div className="text-center py-16">
          <RotateCcw className="mx-auto h-12 w-12 text-muted-foreground/50" />
          <p className="mt-4 text-muted-foreground">暂无退款申请</p>
        </div>
      ) : (
        <div className="rounded-lg border overflow-y-auto" style={{ maxHeight: "calc(100vh - 360px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>退款单号</TableHead>
                <TableHead>学生</TableHead>
                <TableHead>课程</TableHead>
                <TableHead className="text-right">课时</TableHead>
                <TableHead className="text-right">金额</TableHead>
                <TableHead>申请人</TableHead>
                <TableHead>申请时间</TableHead>
                <TableHead>状态</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((r) => {
                const st = APPROVAL_STATUS[r.approvalStatus] || { label: "-", variant: "outline" as const };
                return (
                  <TableRow key={r.id}>
                    <TableCell className="font-mono text-xs">
                      <div className="flex items-center gap-1">
                        {r.no}
                        {isApprovalRejectedPlan(r.plan) ? (
                          <Badge variant="outline" className="text-[10px] border-destructive/60 text-destructive bg-destructive/10">审批拒退</Badge>
                        ) : isReconcileMismatchPlan(r.plan) ? (
                          <Badge variant="outline" className="text-[10px] border-orange-500/60 text-orange-700 bg-orange-50">金额不符退</Badge>
                        ) : isOrderPlan(r.plan) ? (
                          <Badge variant="outline" className="text-[10px] border-destructive/40 text-destructive">整单退</Badge>
                        ) : isPeriodPlan(r.plan) ? (
                          <Badge variant="outline" className="text-[10px] border-amber-500/60 text-amber-700">按期退</Badge>
                        ) : (
                          <Badge variant="outline" className="text-[10px]">按课时</Badge>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>{r.student?.name || "-"}</TableCell>
                    <TableCell>{r.course?.name || "-"}</TableCell>
                    <TableCell className="text-right">{r.refundPeriods ?? "-"} 节</TableCell>
                    <TableCell className="text-right font-medium">{formatMoney(r.refundPrice)}</TableCell>
                    <TableCell>{r.operator?.nickname || "-"}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {new Date(r.createdAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}
                    </TableCell>
                    <TableCell><Badge variant={st.variant}>{st.label}</Badge></TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="sm" className="h-7 text-xs"
                        onClick={() => { setTarget(r); setComment(""); }}>
                        {r.approvalStatus === 0 ? "审批" : "查看"}
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {total > 20 && (
        <div className="flex justify-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}>上一页</Button>
          <span className="text-sm text-muted-foreground leading-8">{page} / {Math.ceil(total / 20)}</span>
          <Button variant="outline" size="sm" disabled={page >= Math.ceil(total / 20)}
            onClick={() => setPage((p) => p + 1)}>下一页</Button>
        </div>
      )}

      <Dialog open={!!target} onOpenChange={(o) => { if (!o) setTarget(null); }}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>退款申请 {target?.no}</DialogTitle>
          </DialogHeader>
          {target && (
            <div className="space-y-3 text-sm">
              <div className="grid grid-cols-2 gap-2">
                <div>学生：<span className="font-medium">{target.student?.name || "-"}</span></div>
                <div>课程：<span className="font-medium">{target.course?.name || "-"}</span></div>
                <div>退课时：<span className="font-medium">{target.refundPeriods} 节</span></div>
                <div>退款金额：<span className="font-medium">{formatMoney(target.refundPrice)}</span></div>
                <div>申请人：<span className="font-medium">{target.operator?.nickname || "-"}</span></div>
                <div>状态：
                  <Badge variant={APPROVAL_STATUS[target.approvalStatus]?.variant || "outline"}>
                    {APPROVAL_STATUS[target.approvalStatus]?.label || "-"}
                  </Badge>
                </div>
              </div>

              {target.reason && (
                <div className="rounded-md bg-muted/40 p-2 text-xs">
                  <div className="text-muted-foreground">退款原因</div>
                  <div className="mt-1">{target.reason}</div>
                </div>
              )}

              {/* 金额不符退：显示订单价/实付/差额 */}
              {isReconcileMismatchPlan(target.plan) ? (
                <div className="rounded-md border bg-orange-50 border-orange-200 p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-orange-700 font-medium">对账金额不符 退款工单</span>
                    <span className="text-muted-foreground font-mono">订单 {target.plan.orderNo}</span>
                  </div>
                  <Separator />
                  <div className="grid grid-cols-2 gap-1">
                    <div>支付方式：<span className="font-medium">{PAY_METHOD_LABELS[target.plan.payMethod] || target.plan.payMethod}</span></div>
                    <div>订单应付：<span className="font-medium">{formatMoney(target.plan.orderPrice)}</span></div>
                    <div>实际到账：<span className="font-medium text-orange-700">{formatMoney(target.plan.actualAmount)}</span></div>
                    <div>差额：<span className={`font-medium ${target.plan.delta > 0 ? "text-destructive" : "text-amber-700"}`}>
                      {target.plan.delta > 0 ? "少收 " : "多收 +"}{formatMoney(Math.abs(target.plan.delta))}
                    </span></div>
                    <div className="col-span-2">退款金额：<span className="font-medium text-destructive">{formatMoney(target.refundPrice)}</span>（实到全额原路退）</div>
                    {target.plan.channelOrderNo && (
                      <div className="col-span-2">渠道单号：<span className="font-mono text-[11px]">{target.plan.channelOrderNo}</span></div>
                    )}
                    <div className="col-span-2 mt-1 rounded bg-white border border-orange-200 p-2">
                      <span className="text-muted-foreground">财务说明：</span>
                      <span className="whitespace-pre-wrap">{target.plan.reviewComment}</span>
                    </div>
                  </div>
                </div>
              ) :
              /* 审批拒退：显示原订单 + 支付方式 + 审批拒绝理由 */
              isApprovalRejectedPlan(target.plan) ? (
                <div className="rounded-md border bg-destructive/5 p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-destructive font-medium">审批被拒+客户已扣款 退款工单</span>
                    <span className="text-muted-foreground font-mono">订单 {target.plan.orderNo}</span>
                  </div>
                  <Separator />
                  <div className="grid grid-cols-2 gap-1">
                    <div>支付方式：<span className="font-medium">{PAY_METHOD_LABELS[target.plan.payMethod] || target.plan.payMethod}</span></div>
                    <div>退款金额：<span className="font-medium text-destructive">{formatMoney(target.refundPrice)}</span></div>
                    {target.plan.channelOrderNo && (
                      <div className="col-span-2">渠道单号：<span className="font-mono text-[11px]">{target.plan.channelOrderNo}</span></div>
                    )}
                    <div className="col-span-2 mt-1 rounded bg-amber-50 border border-amber-200 p-2">
                      <span className="text-muted-foreground">审批拒绝理由：</span>
                      <span className="whitespace-pre-wrap">{target.plan.approverComment}</span>
                    </div>
                  </div>
                </div>
              ) : /* 整单退：显示每期明细 + 理论值/实际值/差额 */
              isOrderPlan(target.plan) ? (
                <div className="rounded-md border bg-muted/20 p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-muted-foreground font-medium">整单退费明细（{target.plan.perPeriod.length} 期）</span>
                    <span className="text-muted-foreground">订单 {target.plan.orderNo}</span>
                  </div>
                  <Separator />
                  <table className="w-full">
                    <thead className="text-muted-foreground">
                      <tr>
                        <th className="text-left py-1">期</th>
                        <th className="text-left">课时</th>
                        <th className="text-right">退学费</th>
                        <th className="text-right">退教材</th>
                        <th className="text-right">小计</th>
                      </tr>
                    </thead>
                    <tbody>
                      {target.plan.perPeriod.map((p) => (
                        <tr key={p.orderItemPeriodId} className="border-t">
                          <td className="py-1">
                            #{p.seqNo}
                            {p.season && (
                              <span className="ml-1">{p.seasonYear ?? ""}{SEASON_LABELS[p.season as SeasonCode] ?? p.season}</span>
                            )}
                          </td>
                          <td>
                            {p.consumedHours > 0
                              ? `已消耗 ${p.consumedHours}/${p.periodHours}`
                              : `未消耗 0/${p.periodHours}`}
                          </td>
                          <td className="text-right">{formatMoney(p.theoreticalTuition)}</td>
                          <td className="text-right">
                            {p.textbookRevenueRecognized ? "—" : formatMoney(p.theoreticalTextbook)}
                          </td>
                          <td className="text-right font-medium">{formatMoney(p.theoreticalSubtotal)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <Separator />
                  <div className="grid grid-cols-2 gap-1">
                    <div>理论合计：<span className="font-medium">{formatMoney(target.plan.theoreticalTotal)}</span></div>
                    <div>实际退款：<span className="font-medium text-destructive">{formatMoney(target.plan.actualTotal)}</span></div>
                    {target.plan.difference !== 0 && (
                      <div className="col-span-2">
                        差额：<span className={target.plan.difference > 0 ? "font-medium text-destructive" : "font-medium text-amber-700"}>
                          {target.plan.difference > 0 ? "多退 +" : "少退 "}{formatMoney(Math.abs(target.plan.difference))}
                        </span>
                      </div>
                    )}
                    {target.plan.differenceReason && (
                      <div className="col-span-2 mt-1 rounded bg-amber-50 border border-amber-200 p-2">
                        <span className="text-muted-foreground">差额说明：</span>
                        <span className="whitespace-pre-wrap">{target.plan.differenceReason}</span>
                      </div>
                    )}
                  </div>
                </div>
              ) : isPeriodPlan(target.plan) ? (
                <div className="rounded-md border bg-muted/20 p-3 space-y-2 text-xs">
                  <div className="text-muted-foreground font-medium">按期退费明细（{target.plan.length} 期）</div>
                  <Separator />
                  <table className="w-full">
                    <thead className="text-muted-foreground">
                      <tr>
                        <th className="text-left py-1">期</th>
                        <th className="text-right">课时</th>
                        <th className="text-right">退学费</th>
                        <th className="text-right">退教材</th>
                        <th className="text-right">小计</th>
                      </tr>
                    </thead>
                    <tbody>
                      {target.plan.map((p) => (
                        <tr key={p.orderItemPeriodId} className="border-t">
                          <td className="py-1">#{p.seqNo}</td>
                          <td className="text-right">{p.periodHours}</td>
                          <td className="text-right">{formatMoney(p.tuition)}</td>
                          <td className="text-right">{formatMoney(p.textbookPaid)}</td>
                          <td className="text-right font-medium">{formatMoney(p.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : Array.isArray(target.plan) && target.plan.length > 0 ? (
                <div className="rounded-md border bg-muted/20 p-3 space-y-1">
                  <div className="text-xs text-muted-foreground">FIFO 扣减计划（先买先退）</div>
                  <Separator />
                  {(target.plan as ClassHourPlanItem[]).map((p, i) => (
                    <div key={p.classHourId} className="flex items-center justify-between text-xs">
                      <span>{i + 1}. 单价 {formatMoney(p.unitPrice)}</span>
                      <span className="font-medium">退 {p.periods} 节 = {formatMoney(p.amount)}</span>
                    </div>
                  ))}
                </div>
              ) : null}

              {target.approvalStatus === 0 ? (
                <div>
                  <div className="text-xs text-muted-foreground mb-1">审批备注</div>
                  <Textarea
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder="可选"
                    rows={2}
                  />
                  {isReconcileMismatchPlan(target.plan) ? (
                    <p className="mt-2 text-xs text-destructive">
                      通过后将订单标记为「已取消」+ 课时全额回收 + 释放优惠券/线索/定金 + 支付单标「已退款」。请先到{PAY_METHOD_LABELS[target.plan.payMethod] || "渠道方"}商户后台将实到 {formatMoney(target.plan.actualAmount)} 原路退给客户再点通过；销售如需重启交易请让客户重新下单。
                    </p>
                  ) : isApprovalRejectedPlan(target.plan) ? (
                    <p className="mt-2 text-xs text-destructive">
                      通过后将订单标记为「已取消」+ 课时全额回收 + 释放优惠券/线索/定金 + 支付单标「已退款」。请先到{PAY_METHOD_LABELS[target.plan.payMethod] || "渠道方"}商户后台完成原路退款再点通过；系统仅记账不调用渠道 SDK。
                    </p>
                  ) : isPeriodPlan(target.plan) ? (
                    <p className="mt-2 text-xs text-muted-foreground">
                      通过后将整期退费、标记每期 refundedAt、班级课时与学费同步扣减（仅记账，暂不联动线上退款）。
                    </p>
                  ) : (
                    <p className="mt-2 text-xs text-muted-foreground">
                      通过后将按 FIFO 冻结计划执行课时扣减并记账（仅记账，暂不联动线上退款）。
                    </p>
                  )}
                </div>
              ) : target.approveComment ? (
                <div className="rounded-md bg-muted/40 p-2 text-xs">
                  <div className="text-muted-foreground">
                    {target.approver?.nickname || "-"} · {target.approvedAt ? new Date(target.approvedAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" }) : ""}
                  </div>
                  <div className="mt-1">{target.approveComment}</div>
                </div>
              ) : null}
            </div>
          )}
          <DialogFooter>
            {target?.approvalStatus === 0 ? (
              <>
                <Button variant="outline" onClick={() => setTarget(null)} disabled={submitting}>取消</Button>
                <Button variant="destructive" onClick={() => handleAction("reject")} disabled={submitting}>
                  拒绝
                </Button>
                <Button onClick={() => handleAction("approve")} disabled={submitting}>
                  通过
                </Button>
              </>
            ) : (
              <Button variant="outline" onClick={() => setTarget(null)}>关闭</Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
