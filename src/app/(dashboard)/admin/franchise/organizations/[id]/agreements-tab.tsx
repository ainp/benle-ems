"use client";

/**
 * 加盟协议 tab — FranchiseAgreement CRUD（M2.4 阶段 6）
 *
 * 复用 settings 下完整组件：
 *   - franchise-agreement-form-dialog.tsx（294 行，含七牛 PDF 直传完整闭环）
 *   - franchise-agreement-terminate-dialog.tsx
 *
 * 列表 API：GET /api/franchise-agreements?organizationId={orgId}
 * 详情页锁定模式：lockedOrg 关闭 picker 直接显示当前 org
 */

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { useMutation } from "@/hooks/use-fetch";
import { Pencil, FileSignature, Ban, FileText } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import {
  FranchiseAgreementFormDialog,
} from "../_components/franchise-agreement-form-dialog";
import { FranchiseAgreementTerminateDialog } from "../_components/franchise-agreement-terminate-dialog";
import type { FranchiseAgreementRow } from "../_components/types";

const ROYALTY_BASE_LABELS: Record<string, string> = {
  gross_revenue: "毛收入",
  net_revenue: "净收入",
  tuition_only: "仅学费",
};

const STATUS_BADGE: Record<number, { label: string; variant: "default" | "secondary" | "outline" | "destructive" }> = {
  0: { label: "已终止", variant: "outline" },
  1: { label: "生效中", variant: "default" },
  2: { label: "待签", variant: "secondary" },
};

interface Props {
  orgId: string;
  isHQ: boolean;
}

export function AgreementsTab({ orgId, isHQ }: Props) {
  const [rows, setRows] = useState<FranchiseAgreementRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [orgCode, setOrgCode] = useState<string>("");
  const [orgName, setOrgName] = useState<string>("");
  const [formOpen, setFormOpen] = useState(false);
  const [editingRow, setEditingRow] = useState<FranchiseAgreementRow | null>(null);
  const [terminateRow, setTerminateRow] = useState<FranchiseAgreementRow | null>(null);
  // useMutation 仅用于错误吐 toast；终止动作直接走子 Dialog
  useMutation();

  const load = useCallback(() => {
    setLoading(true);
    fetch(`/api/franchise-agreements?organizationId=${orgId}`)
      .then((r) => r.json())
      .then((j) => {
        if (j.success) setRows(j.data);
      })
      .finally(() => setLoading(false));
  }, [orgId]);

  // 拉 org 详情（lockedOrg 需要 name + code）
  useEffect(() => {
    fetch(`/api/organizations/${orgId}`)
      .then((r) => r.json())
      .then((j) => {
        if (j.success) {
          setOrgCode(j.data.code);
          setOrgName(j.data.name);
        }
      });
  }, [orgId]);

  useEffect(() => { load(); }, [load]);

  function openCreate() { setEditingRow(null); setFormOpen(true); }
  function openEdit(r: FranchiseAgreementRow) { setEditingRow(r); setFormOpen(true); }

  if (isHQ) {
    return (
      <div className="h-full flex items-center justify-center text-muted-foreground text-sm">
        加盟协议仅对加盟商生效，HQ 总部无合同
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col gap-4">
      <div className="shrink-0 flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          加盟协议含分润规则、月管理费、保底营收、合同 PDF。生效后字段不可改，需走「终止 + 重新签订」。
        </p>
        <Button size="sm" onClick={openCreate}>
          <FileSignature className="h-4 w-4 mr-1" />
          新增合同
        </Button>
      </div>

      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : (
        <div className="rounded-lg border flex-1 min-h-0 overflow-y-auto" style={{ maxHeight: "calc(100vh - 360px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>合同编号</TableHead>
                <TableHead>有效期</TableHead>
                <TableHead>分润</TableHead>
                <TableHead>月管理费</TableHead>
                <TableHead>结算日</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>PDF</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="p-0">
                    <EmptyState size="sm" icon={FileText} title="暂无加盟协议" description="点击右上角「新增合同」开始" />
                  </TableCell>
                </TableRow>
              ) : rows.map((r) => {
                const ratePct = (Number(r.royaltyRate) * 100).toFixed(2).replace(/\.?0+$/, "");
                const badge = STATUS_BADGE[r.status] ?? STATUS_BADGE[2];
                return (
                  <TableRow key={r.id}>
                    <TableCell className="font-mono text-xs">{r.contractNo}</TableCell>
                    <TableCell className="text-xs">
                      {new Date(r.effectiveFrom).toISOString().slice(0, 10)} ~{" "}
                      {new Date(r.effectiveTo).toISOString().slice(0, 10)}
                    </TableCell>
                    <TableCell className="text-xs">
                      <span className="font-medium">{ratePct}%</span>
                      <span className="text-muted-foreground"> / {ROYALTY_BASE_LABELS[r.royaltyBase] ?? r.royaltyBase}</span>
                    </TableCell>
                    <TableCell className="text-xs">¥{Number(r.monthlyManagementFee).toFixed(2)}</TableCell>
                    <TableCell className="text-xs text-center">{r.settlementDay}</TableCell>
                    <TableCell><Badge variant={badge.variant}>{badge.label}</Badge></TableCell>
                    <TableCell>
                      {r.contractPdfUrl ? (
                        <a href={r.contractPdfUrl} target="_blank" rel="noreferrer" className="text-xs text-primary underline">
                          查看
                        </a>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex gap-2 justify-end">
                        {r.status === 2 && (
                          <Button size="sm" variant="outline" onClick={() => openEdit(r)}>
                            <Pencil className="h-3 w-3 mr-1" />编辑
                          </Button>
                        )}
                        {r.status === 1 && (
                          <Button size="sm" variant="outline" onClick={() => setTerminateRow(r)}>
                            <Ban className="h-3 w-3 mr-1" />终止
                          </Button>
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

      {orgCode && orgName && (
        <FranchiseAgreementFormDialog
          open={formOpen}
          onOpenChange={setFormOpen}
          agreement={editingRow}
          onSuccess={() => { setFormOpen(false); load(); }}
          lockedOrg={{ id: orgId, name: orgName, code: orgCode }}
        />
      )}

      <FranchiseAgreementTerminateDialog
        open={!!terminateRow}
        onOpenChange={(open) => !open && setTerminateRow(null)}
        agreement={terminateRow}
        onSuccess={() => { setTerminateRow(null); load(); }}
      />
    </div>
  );
}
