"use client";

import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import { UserOrganizationFormDialog, type UserOrganizationRow } from "./user-organization-form-dialog";

/**
 * 设置 → 加盟商 → 用户授权 sub-tab（M2.3c）
 *
 * 列出所有 UserOrganization 关系。当前阶段仅 super_admin/hq_admin 可见。
 *
 * 单租户期典型场景：super_admin × N 已 backfill 挂 HQ.hq_admin（M2.1）；
 * 此页面用于：
 *   - 给特定 user 追加 hq_finance / hq_bd 关系
 *   - 加盟商上线时，给加盟商用户挂 franchisee_owner / franchisee_admin
 */
export function FranchiseAuthorizationsSubTab() {
  const [rows, setRows] = useState<UserOrganizationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<UserOrganizationRow | null>(null);
  const { mutate } = useMutation();

  const load = useCallback(() => {
    setLoading(true);
    fetch("/api/user-organizations")
      .then((r) => r.json())
      .then((json) => { if (json.success) setRows(json.data); })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  async function handleDelete() {
    if (!deleteTarget) return;
    const result = await mutate(`/api/user-organizations?id=${deleteTarget.id}`, "DELETE");
    if (!result) return;
    toast.success("授权已撤销");
    setDeleteTarget(null);
    load();
  }

  return (
    <div className="h-full flex flex-col gap-4">
      <div className="shrink-0 flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          用户 × 主体 × 角色 授权关系。hq_admin/hq_finance/hq_bd 挂 HQ；franchisee_owner/franchisee_admin 挂加盟商。
        </p>
        <Button size="sm" onClick={() => setDialogOpen(true)}>新增授权</Button>
      </div>
      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : (
        <div className="rounded-md border flex-1 min-h-0 overflow-y-auto" style={{ maxHeight: "calc(100vh - 340px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>用户</TableHead>
                <TableHead>用户状态</TableHead>
                <TableHead>主体</TableHead>
                <TableHead>主体类型</TableHead>
                <TableHead>scopeRole</TableHead>
                <TableHead>授权时间</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow><TableCell colSpan={7} className="text-center py-8 text-muted-foreground">暂无授权</TableCell></TableRow>
              ) : rows.map((r) => (
                <TableRow key={r.id}>
                  <TableCell className="font-medium">
                    {r.user?.nickname ?? "—"}
                    <span className="text-xs text-muted-foreground ml-2">{r.user?.username}</span>
                  </TableCell>
                  <TableCell>
                    {r.user?.deletedAt ? (
                      <Badge variant="destructive">已删除</Badge>
                    ) : r.user?.status === 0 ? (
                      <Badge variant="outline">停用</Badge>
                    ) : (
                      <Badge variant="default">正常</Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    {r.organization?.name}
                    <span className="text-xs text-muted-foreground ml-2 font-mono">{r.organization?.code}</span>
                  </TableCell>
                  <TableCell>
                    <Badge variant={r.organization?.type === "direct" ? "default" : "secondary"}>
                      {r.organization?.type === "direct" ? "直营总部" : "加盟商"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className="font-mono">{r.scopeRole}</Badge>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {new Date(r.createdAt).toISOString().slice(0, 10)}
                  </TableCell>
                  <TableCell>
                    <Button size="sm" variant="outline" onClick={() => setDeleteTarget(r)}>撤销</Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <UserOrganizationFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        onSuccess={() => { setDialogOpen(false); load(); }}
      />

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>撤销「{deleteTarget?.user?.nickname}」对「{deleteTarget?.organization?.name}」的 {deleteTarget?.scopeRole} 授权？</AlertDialogTitle>
            <AlertDialogDescription>
              撤销后该用户立即失去对应 scopeRole 权限；如果是 HQ.hq_admin 的最后一条，撤销会被拒绝（避免清空所有 hq_admin）。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete}>确认撤销</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
