"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/money";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";

interface TransferRecord {
  id: string;
  fromSeason: string;
  fromSeasonYear: number;
  toSeason: string;
  toSeasonYear: number;
  transferKind: string;
  status: string;
  priceDeltaCents: number | null;
  createdAt: string;
  operator: { id: string; nickname: string } | null;
  upgradeOrder: { id: string; no: string; status: number } | null;
  refund: { id: string; no: string; approvalStatus: number } | null;
  note: string | null;
}

const SEASON: Record<string, string> = { spring: "春", summer: "暑", autumn: "秋", winter: "寒" };
const KIND_LABEL: Record<string, string> = { same: "同档", upgrade: "升档（补差）", downgrade: "降档（退差）" };

type Tone = "default" | "secondary" | "outline" | "destructive";

/**
 * 根据 transfer 状态 + 关联订单/退款的子状态计算精确的"下一步"
 * - pending + upgrade + 补差订单 status=0 → 待客户付款
 * - pending + upgrade + 补差订单 status=5 → 待财务对账
 * - pending + upgrade + 补差订单 status=30 → 补差订单已取消（孤儿）
 * - pending + downgrade + Refund.approvalStatus=0 → 待财务审批退差
 * - pending + downgrade + Refund.approvalStatus=2 → 退差被拒
 */
function deriveStatus(t: TransferRecord): { text: string; tone: Tone; hint: string } {
  if (t.status === "cancelled") {
    return { text: "已撤销", tone: "secondary", hint: "" };
  }
  if (t.status === "active") {
    return { text: "已生效", tone: "default", hint: "原合同已作废，新合同已生成（家长已签过则自动复用签字）" };
  }
  // pending 子状态
  if (t.transferKind === "upgrade") {
    if (!t.upgradeOrder) return { text: "待补差订单创建", tone: "outline", hint: "（旧版数据）" };
    switch (t.upgradeOrder.status) {
      case 0: return { text: "待客户付款", tone: "outline", hint: `客户支付补差订单 ${t.upgradeOrder.no} 后自动激活（合同会同步更新）` };
      case 5: return { text: "待财务对账", tone: "outline", hint: `${t.upgradeOrder.no} 已支付，待财务对账通过后自动激活（合同会同步更新）` };
      case 10: return { text: "已对账·激活中", tone: "outline", hint: "应已自动激活，如长时间未生效请联系运维" };
      case 30: return { text: "补差订单已取消", tone: "destructive", hint: "请重新发起转期" };
      default: return { text: "待处理", tone: "outline", hint: "" };
    }
  }
  if (t.transferKind === "downgrade") {
    if (!t.refund) return { text: "待退款单创建", tone: "outline", hint: "（旧版数据）" };
    switch (t.refund.approvalStatus) {
      case 0: return { text: "待财务审批退差", tone: "outline", hint: `退款单 ${t.refund.no} 待财务审批通过后自动激活（合同会同步更新）` };
      case 1: return { text: "已审批·激活中", tone: "outline", hint: "应已自动激活，如长时间未生效请联系运维" };
      case 2: return { text: "退差被拒", tone: "destructive", hint: "请重新发起转期" };
      default: return { text: "待处理", tone: "outline", hint: "" };
    }
  }
  return { text: "待处理", tone: "outline", hint: "" };
}

interface Props {
  periodId: string;
  /** 主期当前班级 ID（用于"撤销后"刷新） */
  onChanged?: () => void;
}

export function PeriodTransferHistory({ periodId, onChanged }: Props) {
  const [records, setRecords] = useState<TransferRecord[] | null>(null);
  const [open, setOpen] = useState(false);
  const { mutate } = useMutation();

  const load = () => {
    fetch(`/api/order-item-periods/${periodId}/transfer`)
      .then((r) => r.json())
      .then((j) => {
        if (j.success) setRecords(j.data ?? []);
      })
      .catch(() => setRecords([]));
  };

  useEffect(() => {
    if (open && records === null) load();
  }, [open, periodId]);

  async function handleCancel(transferId: string) {
    if (!confirm("确定撤销此转期？补差订单将被取消 / 退差申请将被拒绝")) return;
    const result = await mutate(`/api/order-item-periods/${periodId}/transfer/cancel`, "POST", { transferId });
    if (result) {
      toast.success("已撤销");
      load();
      onChanged?.();
    }
  }

  return (
    <div className="mt-1">
      <button
        onClick={() => setOpen((o) => !o)}
        className="text-[10px] text-muted-foreground hover:text-foreground transition-colors"
      >
        {open ? "▼" : "▶"} 转期历史
      </button>
      {open && (
        <div className="mt-1 space-y-1 pl-3 border-l-2 border-muted">
          {records === null && <div className="text-[10px] text-muted-foreground">加载中...</div>}
          {records?.length === 0 && <div className="text-[10px] text-muted-foreground">无转期记录</div>}
          {records?.map((t) => {
            const status = deriveStatus(t);
            const date = new Date(t.createdAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });
            return (
              <div key={t.id} className="py-0.5">
                <div className="text-[10px] flex flex-wrap items-center gap-1.5">
                  <span className="text-muted-foreground">{date.slice(5, 16)}</span>
                  <Badge variant={status.tone} className="text-[9px] px-1">{status.text}</Badge>
                  <Badge variant="outline" className="text-[9px] px-1">{KIND_LABEL[t.transferKind] ?? t.transferKind}</Badge>
                  <span>{t.fromSeasonYear}{SEASON[t.fromSeason]} → {t.toSeasonYear}{SEASON[t.toSeason]}</span>
                  {t.priceDeltaCents != null && t.priceDeltaCents !== 0 && (
                    <span className={t.priceDeltaCents > 0 ? "text-warning-foreground" : "text-info-foreground"}>
                      {t.priceDeltaCents > 0 ? `补 ${formatMoney(t.priceDeltaCents)}` : `退 ${formatMoney(-t.priceDeltaCents)}`}
                    </span>
                  )}
                  {t.upgradeOrder && (
                    <a href={`/orders/${t.upgradeOrder.id}`} className="text-primary hover:underline">
                      补差单 {t.upgradeOrder.no}
                    </a>
                  )}
                  {t.refund && (
                    <span className="text-muted-foreground">退款单 {t.refund.no}</span>
                  )}
                  {t.operator && <span className="text-muted-foreground">· {t.operator.nickname}</span>}
                  {t.note && <span className="text-muted-foreground">· {t.note}</span>}
                  {t.status === "pending" && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-5 px-1.5 text-[9px] text-destructive hover:text-destructive"
                      onClick={() => handleCancel(t.id)}
                    >
                      撤销
                    </Button>
                  )}
                </div>
                {status.hint && (
                  <div className="text-[9px] text-muted-foreground pl-1 mt-0.5">↳ {status.hint}</div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
