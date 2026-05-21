"use client";

/**
 * 月结详情 Dialog（金额面板 + 状态时间线 + 协议字段对照 + 操作区）
 *
 * 操作按钮按 status + 视角动态启用（Codex stop-time review 修正）：
 *   - status=1 待确认 → 确认 / 争议
 *   - status=2 已确认 → 标记已付款 / 争议
 *   - status=3 已付款 → [HQ 财务] 核销 / 争议
 *   - status=4 争议中 → [HQ 财务] 重置为待确认
 *   - status=5 已核销 → 终态只读
 *
 * isHq    = orgScopeAll（super_admin / hq_admin / hq_finance / hq_bd 都为 true）
 * isHqFinance = super_admin OR hq_finance（仅这两类可触发财务写动作）
 */

import { useEffect, useState } from "react";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { toast } from "sonner";
import type { SettlementRow } from "./page";
import { SettlementMarkPaidDialog } from "./settlement-mark-paid-dialog";
import { SettlementMarkDisputeDialog } from "./settlement-mark-dispute-dialog";

interface SettlementDetail extends SettlementRow {
  agreement?: SettlementRow["agreement"] & {
    monthlyManagementFee?: string;
    minMonthlyRevenue?: string | null;
    settlementDay?: number;
    effectiveFrom?: string;
    effectiveTo?: string;
  };
}

const STATUS_BADGE: Record<number, { label: string; variant: "default" | "secondary" | "outline" | "destructive" }> = {
  1: { label: "待确认", variant: "secondary" },
  2: { label: "已确认", variant: "default" },
  3: { label: "已付款", variant: "default" },
  4: { label: "争议中", variant: "destructive" },
  5: { label: "已核销", variant: "outline" },
};

const ROYALTY_BASE_LABELS: Record<string, string> = {
  gross_revenue: "毛收入",
  net_revenue: "净收入",
  tuition_only: "仅学费",
};

function fmtMoney(cents: number) { return `¥${(cents / 100).toFixed(2)}`; }
function fmtDt(iso: string | null | undefined) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
}

interface Props {
  settlementId: string | null;
  isHq: boolean;
  /** M3-A：仅 super_admin / hq_finance 可触发核销/重置 */
  isHqFinance: boolean;
  onClose: () => void;
  onChanged: () => void;
}

export function SettlementDetailDialog({ settlementId, isHq, isHqFinance, onClose, onChanged }: Props) {
  const [row, setRow] = useState<SettlementDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [acting, setActing] = useState<string | null>(null);

  // 子 dialogs
  const [paidDlgOpen, setPaidDlgOpen] = useState(false);
  const [disputeDlgOpen, setDisputeDlgOpen] = useState(false);

  useEffect(() => {
    if (!settlementId) { setRow(null); return; }
    setLoading(true);
    fetch(`/api/franchise-settlements/${settlementId}`)
      .then((r) => r.json())
      .then((j) => {
        if (j.success) setRow(j.data);
        else toast.error(j.error?.message ?? "加载详情失败");
      })
      .catch(() => toast.error("网络异常"))
      .finally(() => setLoading(false));
  }, [settlementId]);

  async function doSimpleAction(action: "confirm" | "reconcile" | "reopen", successMsg: string) {
    if (!row) return;
    setActing(action);
    try {
      const r = await fetch(`/api/franchise-settlements/${row.id}/${action}`, { method: "POST" });
      const j = await r.json();
      if (j.success) {
        toast.success(successMsg);
        setRow(j.data);
        onChanged();
      } else {
        toast.error(j.error?.message ?? "操作失败");
      }
    } catch {
      toast.error("网络异常");
    } finally {
      setActing(null);
    }
  }

  const open = !!settlementId;
  const badge = row ? STATUS_BADGE[row.status] : null;

  return (
    <>
      <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <span>月结详情</span>
              {row && badge && <Badge variant={badge.variant}>{badge.label}</Badge>}
            </DialogTitle>
            <DialogDescription>
              {row ? (
                <span className="font-mono text-xs">
                  {row.organization?.name}（{row.organization?.code}）· {row.periodMonth}
                </span>
              ) : "加载中..."}
            </DialogDescription>
          </DialogHeader>

          {loading ? (
            <div className="py-10 text-center text-muted-foreground">加载中...</div>
          ) : !row ? null : (
            <div className="space-y-5">
              {/* 金额面板 */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <Stat label="毛收入" value={fmtMoney(row.grossRevenueCents)} />
                <Stat label="净收入" value={fmtMoney(row.netRevenueCents)} sub="毛 - 当月退款" />
                <Stat label="学费收入" value={fmtMoney(row.tuitionRevenueCents)} />
                <Stat label="教材收入" value={fmtMoney(row.textbookRevenueCents)} />
                <Stat label="分润金额" value={fmtMoney(row.royaltyAmountCents)} />
                <Stat label="月管理费" value={fmtMoney(row.managementFeeCents)} />
                <Stat label="应付合计" value={fmtMoney(row.totalPayableCents)} highlight />
              </div>

              <Separator />

              {/* 状态时间线 */}
              <section>
                <h4 className="text-sm font-medium mb-2">状态时间线</h4>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <KV k="生成时间" v={fmtDt(row.generatedAt)} />
                  <KV k="确认时间" v={fmtDt(row.confirmedAt)} />
                  <KV k="付款时间" v={fmtDt(row.paidAt)} />
                  <KV k="发票号" v={row.invoiceNo ?? "—"} />
                  {row.invoiceUrl && (
                    <KV k="发票链接" v={<a href={row.invoiceUrl} target="_blank" rel="noreferrer" className="text-blue-600 underline">打开</a>} />
                  )}
                </div>
                {row.remark && (
                  <div className="mt-2 rounded-md bg-muted/40 p-2 text-xs">
                    <div className="font-medium mb-1">备注 / 争议说明</div>
                    <div className="whitespace-pre-wrap text-muted-foreground">{row.remark}</div>
                  </div>
                )}
              </section>

              <Separator />

              {/* 协议字段对照 */}
              <section>
                <h4 className="text-sm font-medium mb-2">分润依据（协议快照）</h4>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <KV k="合同编号" v={<span className="font-mono">{row.agreement?.contractNo ?? "—"}</span>} />
                  <KV k="分润比例" v={row.agreement ? `${(Number(row.agreement.royaltyRate) * 100).toFixed(2).replace(/\.?0+$/, "")}%` : "—"} />
                  <KV k="分润底数" v={row.agreement ? (ROYALTY_BASE_LABELS[row.agreement.royaltyBase] ?? row.agreement.royaltyBase) : "—"} />
                  {row.agreement?.monthlyManagementFee !== undefined && (
                    <KV k="月管理费" v={`¥${Number(row.agreement.monthlyManagementFee).toFixed(2)}`} />
                  )}
                  {row.agreement?.minMonthlyRevenue !== undefined && row.agreement?.minMonthlyRevenue !== null && (
                    <KV k="保底月营收" v={`¥${Number(row.agreement.minMonthlyRevenue).toFixed(2)}`} />
                  )}
                  {row.agreement?.settlementDay !== undefined && (
                    <KV k="结算日" v={`每月 ${row.agreement.settlementDay} 号`} />
                  )}
                </div>
              </section>
            </div>
          )}

          <DialogFooter className="flex-wrap gap-2">
            {row && (
              <>
                {/* status=1 待确认 */}
                {row.status === 1 && (
                  <>
                    <Button
                      size="sm"
                      onClick={() => doSimpleAction("confirm", "已确认月结")}
                      disabled={acting !== null}
                    >
                      确认无误
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => setDisputeDlgOpen(true)}
                      disabled={acting !== null}
                    >
                      标记争议
                    </Button>
                  </>
                )}
                {/* status=2 已确认 */}
                {row.status === 2 && (
                  <>
                    <Button size="sm" onClick={() => setPaidDlgOpen(true)} disabled={acting !== null}>
                      标记已付款
                    </Button>
                    <Button size="sm" variant="destructive" onClick={() => setDisputeDlgOpen(true)} disabled={acting !== null}>
                      标记争议
                    </Button>
                  </>
                )}
                {/* status=3 已付款 */}
                {row.status === 3 && (
                  <>
                    {isHqFinance && (
                      <Button size="sm" onClick={() => doSimpleAction("reconcile", "已核销")} disabled={acting !== null}>
                        核销 (财务)
                      </Button>
                    )}
                    <Button size="sm" variant="destructive" onClick={() => setDisputeDlgOpen(true)} disabled={acting !== null}>
                      标记争议
                    </Button>
                  </>
                )}
                {/* status=4 争议中 → 仅 HQ 财务可重置 */}
                {row.status === 4 && isHqFinance && (
                  <Button size="sm" onClick={() => doSimpleAction("reopen", "已重置为待确认")} disabled={acting !== null}>
                    重置为待确认 (财务)
                  </Button>
                )}
                {/* status=4 争议但当前不是 HQ 财务 → 提示等待 */}
                {row.status === 4 && !isHqFinance && (
                  <span className="text-xs text-muted-foreground self-center">争议态：等待总部财务介入重置</span>
                )}
                {/* status=5 已核销 → 终态只读 */}
                {row.status === 5 && (
                  <span className="text-xs text-muted-foreground self-center">已核销，终态只读</span>
                )}
              </>
            )}
            <Button size="sm" variant="outline" onClick={onClose}>关闭</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {row && (
        <>
          <SettlementMarkPaidDialog
            open={paidDlgOpen}
            onOpenChange={setPaidDlgOpen}
            settlementId={row.id}
            onSuccess={(updated) => { setRow({ ...row, ...updated }); setPaidDlgOpen(false); onChanged(); }}
          />
          <SettlementMarkDisputeDialog
            open={disputeDlgOpen}
            onOpenChange={setDisputeDlgOpen}
            settlementId={row.id}
            onSuccess={(updated) => { setRow({ ...row, ...updated }); setDisputeDlgOpen(false); onChanged(); }}
          />
        </>
      )}
    </>
  );
}

function Stat({ label, value, sub, highlight }: { label: string; value: string; sub?: string; highlight?: boolean }) {
  return (
    <div className={`rounded-md border p-3 ${highlight ? "bg-primary/5 border-primary/30" : ""}`}>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`mt-1 font-mono ${highlight ? "text-lg font-semibold" : "text-sm font-medium"}`}>{value}</div>
      {sub && <div className="text-[11px] text-muted-foreground mt-0.5">{sub}</div>}
    </div>
  );
}

function KV({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="flex gap-2">
      <span className="text-muted-foreground w-20 shrink-0">{k}</span>
      <span className="flex-1">{v}</span>
    </div>
  );
}
