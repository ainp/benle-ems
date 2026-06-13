"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChevronDown, ChevronUp, XCircle, Undo2 } from "lucide-react";
import { CANCEL_REASONS, type CancelReasonCode } from "@/lib/order-cancel-reasons";
import { formatMoney } from "@/lib/money";
import { toast } from "sonner";
import type { OrderDetail } from "./order-detail-types";

const UNDO_WINDOW_MS = 15 * 60 * 1000;

interface Props {
  order: Pick<OrderDetail, "id" | "no" | "cancelledAt" | "cancelReasonCode" | "cancelReason" | "cancelledBy" | "cancelLog">;
  onUndone?: () => void;
}

const TONE_CLASS: Record<"neutral" | "system" | "warning", string> = {
  neutral: "bg-muted text-muted-foreground border-muted",
  system:  "bg-brand-50 text-brand-700 border-brand-200",
  warning: "bg-orange-50 text-orange-700 border-orange-200",
};

export function CancelLogCard({ order, onUndone }: Props) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [undoing, setUndoing] = useState(false);

  // 撤销窗口倒计时（每秒刷新）
  useEffect(() => {
    if (!order.cancelledAt) return;
    const cancelMs = new Date(order.cancelledAt).getTime();
    const remaining = cancelMs + UNDO_WINDOW_MS - Date.now();
    if (remaining <= 0) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [order.cancelledAt]);

  if (!order.cancelledAt) return null;
  const cancelMs = new Date(order.cancelledAt).getTime();
  const remainingMs = cancelMs + UNDO_WINDOW_MS - now;
  const canUndo = remainingMs > 0 && (order.cancelLog?.metadata as { mode?: string } | null)?.mode === "soft_freeze";
  const remainingMin = Math.floor(remainingMs / 60000);
  const remainingSec = Math.floor((remainingMs % 60000) / 1000);

  async function handleUndo() {
    setUndoing(true);
    try {
      const r = await fetch(`/api/orders/${order.id}/undo-cancel`, { method: "POST" });
      const j = await r.json();
      if (j.success) {
        toast.success(`订单 ${order.no} 已恢复`);
        onUndone?.();
      } else {
        toast.error(j.error?.message ?? "撤销失败");
      }
    } finally {
      setUndoing(false);
    }
  }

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
            {new Date(order.cancelledAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}
          </span>
        </div>

        {order.cancelReason && (
          <div className="rounded-md bg-muted/40 p-3 text-muted-foreground whitespace-pre-wrap">
            {order.cancelReason}
          </div>
        )}

        {canUndo && (
          <div className="flex items-center justify-between rounded-md border border-brand-200 bg-brand-50 p-3 text-xs text-brand-700">
            <span>
              ⏱ 还可在 {remainingMin}:{String(remainingSec).padStart(2, "0")} 内撤销取消
            </span>
            <Button size="sm" variant="outline" disabled={undoing} onClick={handleUndo}>
              <Undo2 className="mr-1 h-3 w-3" /> 撤销
            </Button>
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
