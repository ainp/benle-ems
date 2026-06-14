"use client";
import { Receipt } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";

/**
 * 加盟分润 — 月度月结管理（M3-A 第二批 + Codex stop-time review 修正）
 *
 * 路径：/admin/franchise/settlements
 *
 * 三档视角切片（前端按 session 字段切片，后端 service 已细粒度二次守卫）：
 *   - HQ 财务（isHqFinance=true，含 super_admin / hq_finance）：可生成 / 核销 / 重置
 *   - HQ 其他（orgScopeAll=true 但非 isHqFinance，含 hq_admin / hq_bd）：可看全部 + 代签 confirm/markPaid/dispute
 *   - franchisee_owner/admin：仅看自家 + confirm/markPaid/dispute
 *   - 其他角色：路由级拒绝访问（提示无权限）
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useSession } from "next-auth/react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";
import {
  Tabs, TabsContent, TabsList, TabsTrigger,
} from "@/components/ui/tabs";
import { SettlementDetailDialog } from "./settlement-detail-dialog";
import { SettlementGenerateDialog } from "./settlement-generate-dialog";
import { DashboardTab } from "./dashboard-tab";

export interface SettlementRow {
  id: string;
  organizationId: string;
  agreementId: string;
  periodMonth: string;
  grossRevenueCents: number;
  netRevenueCents: number;
  tuitionRevenueCents: number;
  textbookRevenueCents: number;
  royaltyAmountCents: number;
  managementFeeCents: number;
  totalPayableCents: number;
  status: number; // 1/2/3/4/5
  generatedAt: string | null;
  confirmedAt: string | null;
  paidAt: string | null;
  invoiceNo: string | null;
  invoiceUrl: string | null;
  remark: string | null;
  organization?: { id: string; code: string; name: string; type: string };
  agreement?: { id: string; contractNo: string; royaltyRate: string; royaltyBase: string };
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

function fmtMoney(cents: number) {
  return `¥${(cents / 100).toFixed(2)}`;
}

function thisMonth() {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

export default function FranchiseSettlementsPage() {
  const { data: session, status: sessionStatus } = useSession();
  const isHq = session?.user?.orgScopeAll ?? false;
  const isHqFinance = session?.user?.isHqFinance ?? false;
  const scopeRoles = session?.user?.scopeRoles ?? [];
  const isFranchisee = scopeRoles.some((r) => r === "franchisee_owner" || r === "franchisee_admin");
  const hasAccess = isHq || isFranchisee;

  const [rows, setRows] = useState<SettlementRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(20);
  const [loading, setLoading] = useState(false);

  // 筛选
  const [orgFilter, setOrgFilter] = useState<string>("__ALL__");
  const [periodFilter, setPeriodFilter] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<string>("__ALL__");

  // 加盟商下拉（仅 HQ 需要，franchisee 自家就是固定一项）
  const [orgs, setOrgs] = useState<Array<{ id: string; code: string; name: string; type: string }>>([]);

  // dialogs
  const [detailId, setDetailId] = useState<string | null>(null);
  const [generateOpen, setGenerateOpen] = useState(false);

  const load = useCallback(async () => {
    if (!hasAccess) return;
    setLoading(true);
    try {
      const q = new URLSearchParams();
      if (orgFilter && orgFilter !== "__ALL__") q.set("organizationId", orgFilter);
      if (periodFilter) q.set("periodMonth", periodFilter);
      if (statusFilter && statusFilter !== "__ALL__") q.set("status", statusFilter);
      q.set("page", String(page));
      q.set("pageSize", String(pageSize));
      const r = await fetch(`/api/franchise-settlements?${q.toString()}`);
      const j = await r.json();
      if (j.success) {
        setRows(j.data ?? []);
        setTotal(j.meta?.total ?? 0);
      } else {
        toast.error(j.error?.message ?? "加载失败");
      }
    } catch {
      toast.error("网络异常");
    } finally {
      setLoading(false);
    }
  }, [hasAccess, orgFilter, periodFilter, statusFilter, page, pageSize]);

  useEffect(() => {
    if (sessionStatus !== "authenticated") return;
    if (!isHq) { setOrgs([]); return; }
    fetch("/api/organizations")
      .then((r) => r.json())
      .then((j) => {
        if (j.success && Array.isArray(j.data)) {
          setOrgs(j.data.filter((o: { type?: string }) => o.type === "franchisee"));
        }
      })
      .catch(() => {});
  }, [sessionStatus, isHq]);

  useEffect(() => { load(); }, [load]);

  const totalPages = useMemo(() => Math.max(1, Math.ceil(total / pageSize)), [total, pageSize]);

  if (sessionStatus === "loading") return <div className="p-6 text-muted-foreground">加载中...</div>;
  if (!hasAccess) {
    return (
      <div className="p-6">
        <h1 className="text-xl font-semibold mb-2">无权访问</h1>
        <p className="text-sm text-muted-foreground">
          加盟分润仅对总部财务（hq_admin / hq_finance / super_admin）或加盟商负责人（franchisee_owner / franchisee_admin）开放。
        </p>
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col gap-4 p-4">
      <div className="flex items-center justify-between shrink-0">
        <div>
          <h1 className="text-2xl font-semibold">加盟分润月结</h1>
          <p className="text-sm text-muted-foreground mt-1">
            {isHqFinance
              ? "总部财务视角：可生成月结、核销已付款、重置争议；加盟商主动确认 / 标记付款 / 提争议。"
              : isHq
                ? "总部视角（非财务）：可看全部月结并代签 confirm/付款/争议；生成、核销、重置仅限总部财务。"
                : "加盟商视角：仅可见自家月结；核对金额后确认、标记已付款、必要时提交争议。"}
          </p>
        </div>
        {isHqFinance && (
          <Button size="sm" onClick={() => setGenerateOpen(true)}>生成本月月结</Button>
        )}
      </div>

      <Tabs defaultValue={isHq ? "dashboard" : "table"} className="flex-1 min-h-0 flex flex-col">
        {isHq && (
          <TabsList className="self-start">
            <TabsTrigger value="dashboard">运营看板</TabsTrigger>
            <TabsTrigger value="table">月结明细</TabsTrigger>
          </TabsList>
        )}

        {isHq && (
          <TabsContent value="dashboard" className="flex-1 min-h-0 overflow-y-auto">
            <DashboardTab />
          </TabsContent>
        )}

        <TabsContent value="table" className="flex-1 min-h-0 flex flex-col gap-4">

      {/* 筛选条 */}
      <div className="shrink-0 flex flex-wrap items-center gap-2">
        {isHq && (
          <Select value={orgFilter} onValueChange={(v) => { setOrgFilter(v); setPage(1); }}>
            <SelectTrigger className="w-[240px]"><SelectValue placeholder="加盟商" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__ALL__">全部加盟商</SelectItem>
              {orgs.map((o) => (
                <SelectItem key={o.id} value={o.id}>
                  {o.name} <span className="text-xs text-muted-foreground ml-2 font-mono">{o.code}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <Input
          className="w-[160px]"
          placeholder="YYYY-MM"
          value={periodFilter}
          onChange={(e) => { setPeriodFilter(e.target.value); setPage(1); }}
        />
        <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setPage(1); }}>
          <SelectTrigger className="w-[160px]"><SelectValue placeholder="状态" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__ALL__">全部状态</SelectItem>
            <SelectItem value="1">待确认</SelectItem>
            <SelectItem value="2">已确认</SelectItem>
            <SelectItem value="3">已付款</SelectItem>
            <SelectItem value="4">争议中</SelectItem>
            <SelectItem value="5">已核销</SelectItem>
          </SelectContent>
        </Select>
        <Button size="sm" variant="outline" onClick={() => { setOrgFilter("__ALL__"); setPeriodFilter(""); setStatusFilter("__ALL__"); setPage(1); }}>
          重置
        </Button>
        <div className="ml-auto text-xs text-muted-foreground">
          共 {total} 条 / 第 {page} / {totalPages} 页
        </div>
      </div>

      {/* 列表 */}
      <div className="flex-1 min-h-0 overflow-y-auto rounded-lg border" style={{ maxHeight: "calc(100vh - 320px)" }}>
        <Table>
          <TableHeader>
            <TableRow>
              {isHq && <TableHead>加盟商</TableHead>}
              <TableHead>月份</TableHead>
              <TableHead>状态</TableHead>
              <TableHead className="text-right">营收（毛/净）</TableHead>
              <TableHead className="text-right">分润 / 管理费</TableHead>
              <TableHead className="text-right">应付合计</TableHead>
              <TableHead>分润规则</TableHead>
              <TableHead>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow><TableCell colSpan={isHq ? 8 : 7} className="text-center py-8 text-muted-foreground">加载中...</TableCell></TableRow>
            ) : rows.length === 0 ? (
              <TableRow><TableCell colSpan={isHq ? 8 : 7} className="p-0"><EmptyState size="sm" icon={Receipt} title="暂无月结记录" /></TableCell></TableRow>
            ) : rows.map((r) => {
              const badge = STATUS_BADGE[r.status] ?? { label: `未知(${r.status})`, variant: "outline" as const };
              const ratePct = r.agreement ? `${(Number(r.agreement.royaltyRate) * 100).toFixed(2).replace(/\.?0+$/, "")}%` : "—";
              return (
                <TableRow key={r.id} className="cursor-pointer hover:bg-muted/30" onClick={() => setDetailId(r.id)}>
                  {isHq && (
                    <TableCell className="font-medium">
                      {r.organization?.name}
                      <span className="text-xs text-muted-foreground ml-2 font-mono">{r.organization?.code}</span>
                    </TableCell>
                  )}
                  <TableCell className="font-mono text-sm">{r.periodMonth}</TableCell>
                  <TableCell><Badge variant={badge.variant}>{badge.label}</Badge></TableCell>
                  <TableCell className="text-right font-mono text-xs">
                    <div>{fmtMoney(r.grossRevenueCents)}</div>
                    <div className="text-muted-foreground">净 {fmtMoney(r.netRevenueCents)}</div>
                  </TableCell>
                  <TableCell className="text-right font-mono text-xs">
                    <div>{fmtMoney(r.royaltyAmountCents)}</div>
                    <div className="text-muted-foreground">+ {fmtMoney(r.managementFeeCents)} 管理</div>
                  </TableCell>
                  <TableCell className="text-right font-mono font-semibold">{fmtMoney(r.totalPayableCents)}</TableCell>
                  <TableCell className="text-xs">
                    <span className="font-mono">{ratePct}</span>
                    <span className="text-muted-foreground ml-1">/ {r.agreement ? (ROYALTY_BASE_LABELS[r.agreement.royaltyBase] ?? r.agreement.royaltyBase) : "—"}</span>
                  </TableCell>
                  <TableCell>
                    <Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); setDetailId(r.id); }}>
                      详情
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      {/* 分页 */}
      <div className="shrink-0 flex items-center justify-end gap-2">
        <Button size="sm" variant="outline" disabled={page <= 1 || loading} onClick={() => setPage((p) => Math.max(1, p - 1))}>上一页</Button>
        <Button size="sm" variant="outline" disabled={page >= totalPages || loading} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>下一页</Button>
      </div>
        </TabsContent>
      </Tabs>

      <SettlementDetailDialog
        settlementId={detailId}
        isHq={isHq}
        isHqFinance={isHqFinance}
        onClose={() => setDetailId(null)}
        onChanged={() => { load(); }}
      />
      {isHqFinance && (
        <SettlementGenerateDialog
          open={generateOpen}
          onOpenChange={setGenerateOpen}
          orgs={orgs}
          defaultPeriodMonth={thisMonth()}
          onSuccess={() => { setGenerateOpen(false); load(); }}
        />
      )}
    </div>
  );
}
