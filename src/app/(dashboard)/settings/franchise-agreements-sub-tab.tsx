"use client";

import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { FranchiseAgreementFormDialog } from "./franchise-agreement-form-dialog";
import { FranchiseAgreementTerminateDialog } from "./franchise-agreement-terminate-dialog";

/**
 * 设置 → 加盟商 → 加盟协议 sub-tab（M2.4）
 *
 * 状态：1=生效中 0=已终止 2=待签
 *  - 待签可编辑字段；生效中只能终止；终止后只读
 */

export interface FranchiseAgreementRow {
  id: string;
  organizationId: string;
  contractNo: string;
  effectiveFrom: string;
  effectiveTo: string;
  status: number;
  royaltyRate: string; // Prisma Decimal 序列化为 string
  royaltyBase: string;
  monthlyManagementFee: string;
  minMonthlyRevenue: string | null;
  settlementDay: number;
  contractPdfUrl: string | null;
  signedAt: string | null;
  terminatedAt: string | null;
  terminationReason: string | null;
  createdAt: string;
  organization?: { id: string; code: string; name: string; type: "direct" | "franchisee"; status: number };
}

const ROYALTY_BASE_LABELS: Record<string, string> = {
  gross_revenue: "毛收入",
  net_revenue: "净收入",
  tuition_only: "仅学费",
};

export function FranchiseAgreementsSubTab() {
  const [rows, setRows] = useState<FranchiseAgreementRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [editingRow, setEditingRow] = useState<FranchiseAgreementRow | null>(null);
  const [terminateRow, setTerminateRow] = useState<FranchiseAgreementRow | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    fetch("/api/franchise-agreements")
      .then((r) => r.json())
      .then((json) => { if (json.success) setRows(json.data); })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  function openCreate() { setEditingRow(null); setFormOpen(true); }
  function openEdit(r: FranchiseAgreementRow) { setEditingRow(r); setFormOpen(true); }

  return (
    <div className="h-full flex flex-col gap-4">
      <div className="shrink-0 flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          加盟协议：分润规则 / 结算日 / 合同 PDF；待签可改字段，生效后只能终止。
        </p>
        <Button size="sm" onClick={openCreate}>新增协议</Button>
      </div>
      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : (
        <div className="rounded-md border flex-1 min-h-0 overflow-y-auto" style={{ maxHeight: "calc(100vh - 340px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>合同编号</TableHead>
                <TableHead>加盟商</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>生效区间</TableHead>
                <TableHead>分润</TableHead>
                <TableHead>月管理费</TableHead>
                <TableHead>结算日</TableHead>
                <TableHead>PDF</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow><TableCell colSpan={9} className="text-center py-8 text-muted-foreground">暂无加盟协议</TableCell></TableRow>
              ) : rows.map((r) => {
                const ratePct = (Number(r.royaltyRate) * 100).toFixed(2).replace(/\.?0+$/, "");
                return (
                  <TableRow key={r.id}>
                    <TableCell className="font-mono text-xs">{r.contractNo}</TableCell>
                    <TableCell className="font-medium">
                      {r.organization?.name}
                      <span className="text-xs text-muted-foreground ml-2 font-mono">{r.organization?.code}</span>
                    </TableCell>
                    <TableCell>
                      {r.status === 1 ? <Badge variant="default">生效中</Badge>
                        : r.status === 2 ? <Badge variant="secondary">待签</Badge>
                        : <Badge variant="outline">已终止</Badge>}
                    </TableCell>
                    <TableCell className="text-xs">
                      {new Date(r.effectiveFrom).toISOString().slice(0, 10)} ~ {new Date(r.effectiveTo).toISOString().slice(0, 10)}
                    </TableCell>
                    <TableCell className="text-xs">
                      <span className="font-mono">{ratePct}%</span>
                      <span className="text-muted-foreground ml-1">/ {ROYALTY_BASE_LABELS[r.royaltyBase] ?? r.royaltyBase}</span>
                    </TableCell>
                    <TableCell className="text-xs font-mono">¥{Number(r.monthlyManagementFee).toFixed(2)}</TableCell>
                    <TableCell className="text-xs text-center">{r.settlementDay} 号</TableCell>
                    <TableCell>
                      {r.contractPdfUrl
                        ? <a href={r.contractPdfUrl} target="_blank" rel="noreferrer" className="text-xs text-blue-600 underline">查看</a>
                        : <span className="text-xs text-muted-foreground">—</span>}
                    </TableCell>
                    <TableCell>
                      <div className="flex gap-2">
                        <Button
                          size="sm" variant="outline"
                          onClick={() => openEdit(r)}
                          disabled={r.status === 0}
                          title={r.status === 0 ? "已终止协议只读" : r.status === 1 ? "生效中只能查看，如需变更请走终止+重签" : ""}
                        >
                          {r.status === 2 ? "编辑" : "查看"}
                        </Button>
                        {r.status === 1 && (
                          <Button size="sm" variant="destructive" onClick={() => setTerminateRow(r)}>终止</Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <FranchiseAgreementFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        agreement={editingRow}
        onSuccess={() => { setFormOpen(false); load(); }}
      />

      <FranchiseAgreementTerminateDialog
        open={!!terminateRow}
        onOpenChange={(open) => !open && setTerminateRow(null)}
        agreement={terminateRow}
        onSuccess={() => { setTerminateRow(null); load(); }}
      />
    </div>
  );
}
