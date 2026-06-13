"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Download, CheckCircle2, Loader2, FileSignature } from "lucide-react";
import { formatMoney } from "@/lib/money";

interface AgreementItem {
  id: string;
  agreementNo: string;
  sequenceNo: number;
  status: number;
  courseName: string | null;
  totalPeriod: number | null;
  totalAmount: number | null;
  signedAt: string | null;
  pdfUrl: string | null;
  orderItemPeriodId: string | null;
}

const STATUS_LABEL: Record<number, { label: string; variant: "default" | "secondary" | "outline" }> = {
  0: { label: "待签署", variant: "outline" },
  1: { label: "已签署", variant: "default" },
};

function getSignOrderUrl(orderId: string) {
  // 优先用 NEXT_PUBLIC_APP_URL（dev 设为 tunnel 公网域名，手机微信才能扫码进入）；
  // 未配置时回退 window.location.origin（prod 即 ems.ben-le.cn，正常工作）。
  const base =
    process.env.NEXT_PUBLIC_APP_URL ||
    (typeof window !== "undefined" ? window.location.origin : "");
  return `${base}/sign/order/${orderId}`;
}

/** 签署二维码弹窗 — 轮询订单合同状态，签署完成自动关闭 */
function SignQrCodeDialog({
  orderId,
  open,
  onOpenChange,
  onSigned,
}: {
  orderId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSigned: () => void;
}) {
  const [signed, setSigned] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval>>(null);

  // 轮询签署状态
  useEffect(() => {
    if (!open || signed) return;

    const poll = async () => {
      try {
        const res = await fetch(`/api/sign/order/${orderId}`);
        const j = await res.json();
        if (j.success && j.data.signed) {
          setSigned(true);
          if (timerRef.current) clearInterval(timerRef.current);
          setTimeout(() => {
            onOpenChange(false);
            onSigned();
          }, 600);
        }
      } catch { /* 忽略网络错误 */ }
    };

    timerRef.current = setInterval(poll, 1500);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [open, signed, orderId, onOpenChange, onSigned]);

  // 重置状态
  useEffect(() => {
    if (!open) setSigned(false);
  }, [open]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xs">
        <DialogHeader>
          <DialogTitle className="text-sm">扫码签署合同</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col items-center py-4 space-y-3">
          {signed ? (
            <>
              <CheckCircle2 className="h-16 w-16 text-green-500" />
              <p className="text-sm font-medium">签署成功</p>
            </>
          ) : (
            <>
              <QRCodeSVG value={getSignOrderUrl(orderId)} size={200} />
              <p className="text-xs text-muted-foreground text-center">
                家长扫码后一次签署，系统自动生成合规合同
              </p>
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Loader2 className="h-3 w-3 animate-spin" />
                等待家长扫码签署...
              </div>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function AgreementListCard({
  orderId,
  agreements,
  periodIdToDisplaySeq,
  onRefresh,
}: {
  orderId: string;
  agreements: AgreementItem[];
  /** 期 id → 时间线排序后的展示序号（订单详情页传入） */
  periodIdToDisplaySeq?: Record<string, number>;
  onRefresh?: () => void;
}) {
  const [qrOpen, setQrOpen] = useState(false);

  const handleSigned = useCallback(() => {
    onRefresh?.();
  }, [onRefresh]);

  const onRefreshRef = useRef(onRefresh);
  useEffect(() => { onRefreshRef.current = onRefresh; }, [onRefresh]);

  // 过滤已作废 (status=2)
  const visibleAgreements = agreements.filter((a) => a.status !== 2);

  // 重排：按 periodIdToDisplaySeq 把每份合同的"展示序号"映射出来；
  // 无映射（如 1 课时单期、商品订单或旧数据）→ 按原 sequenceNo 排尾部
  const sortedAgreements = [...visibleAgreements]
    .map((a) => {
      const displaySeq = a.orderItemPeriodId && periodIdToDisplaySeq
        ? periodIdToDisplaySeq[a.orderItemPeriodId] ?? null
        : null;
      return { ...a, displaySeq };
    })
    .sort((a, b) => {
      // 有 displaySeq 的优先按 displaySeq；无映射的按原 sequenceNo
      if (a.displaySeq != null && b.displaySeq != null) return a.displaySeq - b.displaySeq;
      if (a.displaySeq != null) return -1;
      if (b.displaySeq != null) return 1;
      return a.sequenceNo - b.sequenceNo;
    });

  const hasPendingPdf = sortedAgreements.some((a) => a.status === 1 && !a.pdfUrl);
  useEffect(() => {
    if (!hasPendingPdf) return;
    const start = Date.now();
    const timer = setInterval(() => {
      if (Date.now() - start > 60_000) {
        clearInterval(timer);
        return;
      }
      onRefreshRef.current?.();
    }, 2000);
    return () => clearInterval(timer);
  }, [hasPendingPdf]);

  const notSigned = sortedAgreements.length === 0;

  return (
    <>
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="text-base">
              合同 {sortedAgreements.length > 0 ? `(${sortedAgreements.length} 份)` : ""}
            </CardTitle>
            {notSigned && (
              <Button size="sm" variant="outline" onClick={() => setQrOpen(true)}>
                <FileSignature className="mr-2 h-4 w-4" />
                签署合同
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {notSigned ? (
            <p className="text-sm text-muted-foreground">
              尚未签署合同，点击上方按钮生成二维码供家长扫码签署
            </p>
          ) : (
            <div className="space-y-3">
              {sortedAgreements.map((ag) => {
                const st = STATUS_LABEL[ag.status] || { label: "未知", variant: "outline" as const };
                const labelSeq = ag.displaySeq ?? ag.sequenceNo;
                return (
                  <div
                    key={ag.id}
                    className="flex items-center justify-between rounded-md border px-3 py-2"
                  >
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium truncate">
                          {ag.courseName} (第{labelSeq}份)
                        </span>
                        <Badge variant={st.variant} className="text-xs shrink-0">{st.label}</Badge>
                      </div>
                      <div className="flex gap-4 text-xs text-muted-foreground">
                        <span>{ag.totalPeriod}课时</span>
                        <span>{formatMoney(ag.totalAmount ?? 0)}</span>
                        <span className="font-mono">{ag.agreementNo}</span>
                      </div>
                      {ag.signedAt && (
                        <p className="text-xs text-muted-foreground">
                          签署日期 {new Date(ag.signedAt).toLocaleDateString("zh-CN")}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0 ml-2">
                      {ag.status === 1 && ag.pdfUrl ? (
                        <Button variant="outline" size="icon" className="h-8 w-8" asChild>
                          <a href={ag.pdfUrl} target="_blank" rel="noopener noreferrer">
                            <Download className="h-4 w-4" />
                          </a>
                        </Button>
                      ) : ag.status === 1 ? (
                        <span className="text-xs text-muted-foreground italic">PDF 生成中…</span>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <SignQrCodeDialog
        orderId={orderId}
        open={qrOpen}
        onOpenChange={setQrOpen}
        onSigned={handleSigned}
      />
    </>
  );
}
