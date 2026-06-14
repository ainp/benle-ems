"use client";

/**
 * 数据移交 tab — DataExportJob 列表 + 手动入队（M4 阶段 5）
 *
 * 仅加盟商可见（HQ 跳过）；只有 status=0（已下线）的 organization 才能手动入队。
 *
 * API：
 *   - GET /api/admin/data-exports?organizationId={orgId}
 *   - POST /api/admin/data-exports
 *   - GET /api/admin/data-exports/[id]/download → 302 七牛签名 URL
 */

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Download, FileDown, RefreshCw } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { toast } from "sonner";

interface DataExportJobRow {
  id: string;
  organizationId: string;
  scope: string;
  format: string;
  status: number;
  requestedBy: string | null;
  filePath: string | null;
  fileSize: string | null; // BigInt 已转 string
  rowCount: number | null;
  expiresAt: string | null;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  organization?: { id: string; code: string; name: string; type: string };
}

const STATUS_BADGE: Record<number, { label: string; variant: "default" | "secondary" | "outline" | "destructive" }> = {
  0: { label: "排队中", variant: "secondary" },
  1: { label: "处理中", variant: "secondary" },
  2: { label: "已完成", variant: "default" },
  3: { label: "失败", variant: "destructive" },
};

interface Props {
  orgId: string;
  orgStatus: number; // 1=活跃 0=停用
  isHQ: boolean;
}

function fmtSize(bytes: string | null): string {
  if (!bytes) return "—";
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

function fmtTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toISOString().slice(0, 19).replace("T", " ");
}

export function DataExportTab({ orgId, orgStatus, isHQ }: Props) {
  const [rows, setRows] = useState<DataExportJobRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [triggering, setTriggering] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    fetch(`/api/admin/data-exports?organizationId=${orgId}`)
      .then((r) => r.json())
      .then((j) => {
        if (j.success) setRows(j.data);
        else toast.error(j.message ?? "加载导出列表失败");
      })
      .catch(() => toast.error("加载导出列表失败"))
      .finally(() => setLoading(false));
  }, [orgId]);

  useEffect(() => { load(); }, [load]);

  if (isHQ) {
    return (
      <div className="h-full flex items-center justify-center text-muted-foreground text-sm">
        数据移交仅对加盟商生效，HQ 总部无数据导出场景
      </div>
    );
  }

  async function handleTrigger() {
    if (triggering) return;
    if (orgStatus !== 0) {
      toast.warning("仅已下线（终止全部生效合同）的加盟商可手动导出数据");
      return;
    }
    if (!confirm("将生成包含 students/orders/payments/refunds/class_hours/contracts 的完整 xlsx 包。继续？")) {
      return;
    }
    setTriggering(true);
    try {
      const r = await fetch("/api/admin/data-exports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId: orgId, scope: "full", format: "xlsx" }),
      });
      const j = await r.json();
      if (j.success) {
        toast.success("已入队，请稍后刷新查看");
        load();
      } else {
        toast.error(j.message ?? "入队失败");
      }
    } catch (e) {
      toast.error(`入队失败：${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setTriggering(false);
    }
  }

  // 直接打开下载（302 → 七牛签名 URL，浏览器自动跟随）
  function handleDownload(id: string) {
    window.open(`/api/admin/data-exports/${id}/download`, "_blank");
  }

  const triggerDisabled = orgStatus !== 0 || triggering;
  const triggerHint =
    orgStatus !== 0
      ? "仅已下线加盟商可手动导出"
      : "立即触发完整数据导出（30 分钟内同 org 仅可一次）";

  return (
    <div className="h-full flex flex-col gap-4">
      <div className="shrink-0 flex items-start justify-between gap-4">
        <div className="text-sm text-muted-foreground space-y-1">
          <p>
            加盟协议终止时自动生成完整数据移交 xlsx（含学生/订单/支付/退款/课时/合同 6 sheet），
            文件保留 7 天后过期。生成完成后会推送总部财务站内通知。
          </p>
          <p>
            手动触发仅在加盟商「已下线」状态下可用，多用于初次生成失败后的重试场景。
          </p>
        </div>
        <div className="flex gap-2 shrink-0">
          <Button size="sm" variant="outline" onClick={load} disabled={loading}>
            <RefreshCw className={`h-4 w-4 mr-1 ${loading ? "animate-spin" : ""}`} />
            刷新
          </Button>
          <Button size="sm" onClick={handleTrigger} disabled={triggerDisabled} title={triggerHint}>
            <FileDown className="h-4 w-4 mr-1" />
            {triggering ? "提交中..." : "立即生成"}
          </Button>
        </div>
      </div>

      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : (
        <div className="rounded-lg border flex-1 min-h-0 overflow-y-auto" style={{ maxHeight: "calc(100vh - 360px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>任务 ID</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>范围/格式</TableHead>
                <TableHead className="text-right">行数</TableHead>
                <TableHead className="text-right">大小</TableHead>
                <TableHead>创建时间</TableHead>
                <TableHead>完成时间</TableHead>
                <TableHead>过期时间</TableHead>
                <TableHead>错误信息</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} className="p-0">
                    <EmptyState size="sm" icon={Download} title="暂无导出任务" />
                  </TableCell>
                </TableRow>
              ) : rows.map((r) => {
                const badge = STATUS_BADGE[r.status] ?? STATUS_BADGE[0];
                const expired = r.expiresAt && new Date(r.expiresAt).getTime() <= Date.now();
                const canDownload = r.status === 2 && !!r.filePath && !expired;
                return (
                  <TableRow key={r.id}>
                    <TableCell className="font-mono text-xs">{r.id.slice(0, 8)}…</TableCell>
                    <TableCell>
                      <Badge variant={badge.variant}>{badge.label}</Badge>
                      {expired && r.status === 2 ? (
                        <span className="ml-2 text-xs text-muted-foreground">（已过期）</span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-xs">{r.scope} / {r.format}</TableCell>
                    <TableCell className="text-right text-xs">{r.rowCount ?? "—"}</TableCell>
                    <TableCell className="text-right text-xs">{fmtSize(r.fileSize)}</TableCell>
                    <TableCell className="text-xs">{fmtTime(r.createdAt)}</TableCell>
                    <TableCell className="text-xs">{fmtTime(r.completedAt)}</TableCell>
                    <TableCell className="text-xs">{fmtTime(r.expiresAt)}</TableCell>
                    <TableCell className="text-xs text-destructive max-w-[240px] truncate" title={r.errorMessage ?? ""}>
                      {r.errorMessage ?? "—"}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!canDownload}
                        onClick={() => handleDownload(r.id)}
                        title={canDownload ? "下载 xlsx" : "无可下载文件"}
                      >
                        <Download className="h-3 w-3 mr-1" />下载
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
