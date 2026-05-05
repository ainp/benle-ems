"use client";

import { useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChevronDown, ChevronUp, XCircle } from "lucide-react";
import { CANCEL_REASONS, type CancelReasonCode } from "@/lib/order-cancel-reasons";
import { formatMoney } from "@/lib/money";
import type { OrderDetail } from "./order-detail-types";

interface Props {
  order: Pick<OrderDetail, "cancelledAt" | "cancelReasonCode" | "cancelReason" | "cancelledBy" | "cancelLog">;
}

const TONE_CLASS: Record<"neutral" | "system" | "warning", string> = {
  neutral: "bg-muted text-muted-foreground border-muted",
  system:  "bg-blue-50 text-blue-700 border-blue-200",
  warning: "bg-orange-50 text-orange-700 border-orange-200",
};

export function CancelLogCard({ order }: Props) {
  const [open, setOpen] = useState(false);
  if (!order.cancelledAt) return null;

  const code = order.cancelReasonCode as CancelReasonCode | null;
  const meta = code ? CANCEL_REASONS[code] : null;
  const meta2 = meta ?? { label: "未知原因", badgeTone: "neutral" as const };

  const md = order.cancelLog?.metadata;
  const hasSnapshot =
    !!md && (
      (md.releasedCouponIds?.length ?? 0) > 0 ||
      (md.releasedPromotionCodeIds?.length ?? 0) > 0 ||
      (md.releasedDepositIds?.length ?? 0) > 0 ||
      (md.closedPaymentIds?.length ?? 0) > 0
    );
  const depositAmount = md?.releasedDepositAmount ?? 0;

  return (
    <Card className="border-destructive/30">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base text-destructive">
          <XCircle className="h-4 w-4" />
          取消记录
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <div className="flex items-center gap-2 flex-wrap">
          <Badge variant="outline" className={TONE_CLASS[meta2.badgeTone]}>{meta2.label}</Badge>
          <span className="text-muted-foreground">·</span>
          <span>{order.cancelledBy?.nickname ?? order.cancelLog?.operator?.nickname ?? "系统"}</span>
          <span className="text-muted-foreground">·</span>
          <span className="text-muted-foreground">
            {new Date(order.cancelledAt).toLocaleString("zh-CN")}
          </span>
        </div>

        {order.cancelReason && (
          <div className="rounded-md bg-muted/40 p-3 text-muted-foreground whitespace-pre-wrap">
            {order.cancelReason}
          </div>
        )}

        {depositAmount > 0 && (
          <div className="rounded-md border border-orange-200 bg-orange-50 p-3 text-xs text-orange-700">
            ⚠️ 释放了 <span className="font-semibold">{formatMoney(depositAmount)}</span> 定金回到学生账户（仍留在系统作可用余额）。
            如需现金退款到银行卡，请到学生详情页「定金」tab 单独发起退款审批。
          </div>
        )}

        {hasSnapshot && (
          <div>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              onClick={() => setOpen((v) => !v)}
            >
              {open ? <ChevronUp className="mr-1 h-3 w-3" /> : <ChevronDown className="mr-1 h-3 w-3" />}
              {open ? "收起副作用快照" : "展开副作用快照"}
            </Button>
            {open && (
              <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-muted-foreground">
                {(md?.closedPaymentIds?.length ?? 0) > 0 && (
                  <div>
                    <div className="font-medium text-foreground mb-0.5">
                      关闭的支付单（{md!.closedPaymentIds!.length} 张，{formatMoney(md!.closedPaymentAmount ?? 0)}）
                    </div>
                    <div className="font-mono break-all">{md!.closedPaymentIds!.join(", ")}</div>
                  </div>
                )}
                {(md?.releasedCouponIds?.length ?? 0) > 0 && (
                  <div>
                    <div className="font-medium text-foreground mb-0.5">
                      释放的优惠券（{md!.releasedCouponIds!.length} 张，{formatMoney(md!.releasedCouponAmount ?? 0)}）
                    </div>
                    <div className="font-mono break-all">{md!.releasedCouponIds!.join(", ")}</div>
                  </div>
                )}
                {(md?.releasedPromotionCodeIds?.length ?? 0) > 0 && (
                  <div>
                    <div className="font-medium text-foreground mb-0.5">
                      释放的优惠码（{md!.releasedPromotionCodeIds!.length} 个，{formatMoney(md!.releasedPromotionCodeAmount ?? 0)}）
                    </div>
                    <div className="font-mono break-all">{md!.releasedPromotionCodeIds!.join(", ")}</div>
                  </div>
                )}
                {(md?.releasedDepositIds?.length ?? 0) > 0 && (
                  <div>
                    <div className="font-medium text-foreground mb-0.5">
                      还原的定金（{md!.releasedDepositIds!.length} 笔，{formatMoney(md!.releasedDepositAmount ?? 0)}）
                    </div>
                    <div className="font-mono break-all">{md!.releasedDepositIds!.join(", ")}</div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
