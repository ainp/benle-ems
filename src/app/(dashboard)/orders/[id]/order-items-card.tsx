"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/money";
import type { OrderDetail } from "./order-detail-types";
import { DISCOUNT_TYPE_MAP } from "./order-detail-types";
import { PeriodClassPickerDialog } from "./period-class-picker-dialog";
import { PeriodRefundDialog } from "./period-refund-dialog";
import { PeriodTransferDialog } from "./period-transfer-dialog";
import { PeriodTransferHistory } from "./period-transfer-history";
import { sortPeriodsByTimeline, SEASON_LABELS, type SeasonCode as Season } from "@/lib/season";
import { toSeason } from "@/lib/course-mode";

interface Props {
  items: OrderDetail["items"];
  discountLogs: OrderDetail["discountLogs"];
  onChanged?: () => void;
  /** 订单状态（用于退费按钮守卫：仅 status=10 允许）*/
  orderStatus?: number;
  /** 整单退费已申请（待审批 / 已通过）→ 隐藏所有期级"退费"按钮 */
  hasPendingOrderRefund?: boolean;
  /** 该订单下已提交「按期退费」待审批工单覆盖的 OrderItemPeriod IDs */
  pendingPeriodRefundIds?: string[];
  /** 是否显示"整单退费"按钮（多期 + status=10 + 无 pending 整单退）+ 触发回调 */
  showOrderRefundButton?: boolean;
  onRequestOrderRefund?: () => void;
}

interface PickerState {
  periodId: string;
  courseId: string | null;
  // rolling 体系订单期 season/seasonYear 为 null（不按季节匹配）
  season: string | null;
  seasonYear: number | null;
  currentClassId: string | null;
}

interface TransferTarget {
  periodId: string;
  currentSeason: Season;
  currentSeasonYear: number;
  courseId: string | null;
}

export function OrderItemsCard({ items, discountLogs, onChanged, orderStatus, hasPendingOrderRefund, pendingPeriodRefundIds, showOrderRefundButton, onRequestOrderRefund }: Props) {
  // 期级"退费"按钮启用条件：订单已对账（status=10）+ 无 pending 整单退
  const refundAllowedByStatus = orderStatus === 10;
  const classPickAllowedByStatus = orderStatus !== undefined && orderStatus >= 5;
  const pendingPeriodIds = new Set(pendingPeriodRefundIds ?? []);
  const [picker, setPicker] = useState<PickerState | null>(null);
  const [refundTarget, setRefundTarget] = useState<{ orderItemId: string; seqNo: number } | null>(null);
  const [transferTarget, setTransferTarget] = useState<TransferTarget | null>(null);

  return (
    <>
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-base">订单项目</CardTitle>
          {showOrderRefundButton && (
            <Button
              variant="outline"
              size="sm"
              className="text-destructive border-destructive/40 hover:bg-destructive/5"
              onClick={onRequestOrderRefund}
            >
              整单退费
            </Button>
          )}
          {hasPendingOrderRefund && (
            <Badge variant="outline" className="text-amber-700 border-amber-300">
              整单退费审批中
            </Badge>
          )}
        </CardHeader>
        <CardContent>
          <div className="space-y-3">
            {items.map((item) => (
              <div key={item.id} className="rounded-md bg-muted/50 px-4 py-3">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-medium">{item.courseName}</p>
                    <p className="text-xs text-muted-foreground">
                      {item.skuName || `${item.period}课时包`} · {item.period}课时
                      {item.periods && item.periods.length > 0 && ` · ${item.periods.length}期`}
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
                {item.periods && item.periods.length > 0 && (
                  <div className="mt-2 space-y-1 border-t pt-2">
                    {sortPeriodsByTimeline(item.periods).map((p, idx) => {
                      const displaySeqNo = idx + 1;
                      const seasonGuarded = toSeason(p.season);
                      const isRollingPeriod = !seasonGuarded || p.seasonYear == null;
                      const transferDisabledReason = p.refundedAt
                        ? "该期已退费"
                        : isRollingPeriod
                          ? "滚动开课课程不支持转期"
                          : p.consumedHours > 0
                            ? `已消耗 ${p.consumedHours} 节，将拆期补满到目标期`
                            : "";
                      return (
                      <div key={p.id}>
                      <div className="flex items-center justify-between text-xs">
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge variant="outline" className="text-[10px] px-1.5">#{displaySeqNo}</Badge>
                          {p.season && p.seasonYear != null ? (
                            <span>{p.seasonYear}{SEASON_LABELS[p.season as Season] ?? p.season}</span>
                          ) : (
                            <span className="text-muted-foreground">不分季节</span>
                          )}
                          <span className="text-muted-foreground">{p.periodHours}节</span>
                          {p.class ? (
                            <Badge variant="secondary" className="text-[10px]">{p.class.no}·{p.class.name}</Badge>
                          ) : (
                            <span className="text-muted-foreground">暂未排班</span>
                          )}
                          {p.textbookRevenueRecognized && (
                            <Badge className="text-[10px] bg-green-600">教材已确认</Badge>
                          )}
                          {p.consumedHours > 0 && (
                            <span className="text-muted-foreground">已消耗 {p.consumedHours} 节</span>
                          )}
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="text-right text-muted-foreground">
                            学费 {formatMoney(p.tuition)}
                            {p.tuitionDiscount > 0 && <span className="text-green-600 ml-1">(-{formatMoney(p.tuitionDiscount)})</span>}
                            <span className="mx-1">·</span>
                            {p.textbookPaid === 0
                              ? (p.textbookOriginalPrice === 0 ? "教材免" : <span className="text-green-600">教材已免</span>)
                              : `教材 ${formatMoney(p.textbookPaid)}`}
                          </span>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-6 px-2 text-[11px]"
                            disabled={!!p.refundedAt || p.consumedHours > 0 || !classPickAllowedByStatus}
                            title={
                              p.refundedAt
                                ? "该期已退费"
                                : !classPickAllowedByStatus
                                  ? "订单尚未支付，无课时可排班"
                                  : ""
                            }
                            onClick={() => setPicker({
                              periodId: p.id,
                              courseId: item.courseId,
                              season: p.season,
                              seasonYear: p.seasonYear,
                              currentClassId: p.class?.id ?? null,
                            })}
                          >
                            {p.class ? "改班" : "选班"}
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-6 px-2 text-[11px]"
                            disabled={!!p.refundedAt || isRollingPeriod}
                            title={transferDisabledReason}
                            onClick={() => {
                              if (!seasonGuarded || p.seasonYear == null) return;
                              setTransferTarget({
                                periodId: p.id,
                                currentSeason: seasonGuarded,
                                currentSeasonYear: p.seasonYear,
                                courseId: item.courseId,
                              });
                            }}
                          >
                            {p.consumedHours > 0 ? "拆期转" : "转期"}
                          </Button>
                          {!hasPendingOrderRefund && (() => {
                            const isPending = pendingPeriodIds.has(p.id);
                            const disabled = !!p.refundedAt || isPending || !refundAllowedByStatus;
                            const label = p.refundedAt
                              ? "已退费"
                              : isPending
                                ? "待审批"
                                : p.consumedHours > 0
                                  ? "退未消耗"
                                  : "退费";
                            const title = p.refundedAt
                              ? "该期已退费"
                              : isPending
                                ? "该期已提交退费申请，等待财务审批"
                                : !refundAllowedByStatus
                                  ? "订单凭证待对账，请联系财务先完成对账（或作废凭证后取消订单）"
                                  : p.consumedHours > 0
                                    ? `已消耗 ${p.consumedHours} 节，将按未消耗部分折算退款`
                                    : "";
                            return (
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-6 px-2 text-[11px] text-destructive hover:text-destructive"
                                disabled={disabled}
                                title={title}
                                onClick={() => setRefundTarget({ orderItemId: item.id, seqNo: p.seqNo })}
                              >
                                {label}
                              </Button>
                            );
                          })()}
                        </div>
                      </div>
                      <PeriodTransferHistory periodId={p.id} onChanged={onChanged} />
                      </div>
                      );
                    })}
                  </div>
                )}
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

      {picker && (
        <PeriodClassPickerDialog
          open={!!picker}
          onOpenChange={(o) => { if (!o) setPicker(null); }}
          periodId={picker.periodId}
          courseId={picker.courseId}
          season={picker.season}
          seasonYear={picker.seasonYear}
          currentClassId={picker.currentClassId}
          onSaved={() => { setPicker(null); onChanged?.(); }}
        />
      )}
      {refundTarget && (
        <PeriodRefundDialog
          open={!!refundTarget}
          onOpenChange={(o) => { if (!o) setRefundTarget(null); }}
          orderItemId={refundTarget.orderItemId}
          seqNo={refundTarget.seqNo}
          onDone={() => { setRefundTarget(null); onChanged?.(); }}
        />
      )}
      {transferTarget && (
        <PeriodTransferDialog
          open={!!transferTarget}
          onOpenChange={(o) => { if (!o) setTransferTarget(null); }}
          periodId={transferTarget.periodId}
          currentSeason={transferTarget.currentSeason}
          currentSeasonYear={transferTarget.currentSeasonYear}
          courseId={transferTarget.courseId}
          onDone={() => { setTransferTarget(null); onChanged?.(); }}
        />
      )}
    </>
  );
}
