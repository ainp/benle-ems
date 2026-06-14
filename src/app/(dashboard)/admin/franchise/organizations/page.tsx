"use client";
import { Building2 } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";

/**
 * 加盟商管理 — 列表页（M2.3 B 方案重构）
 *
 * 路径：/admin/franchise/organizations
 * 权限：sidebar superAdminOnly + API franchise:read/write
 *
 * 行为：
 *   - 列表展示所有 Organization（含 HQ）
 *   - 行点击 → 详情页 /admin/franchise/organizations/[id]
 *   - 新建按钮 → OrganizationFormDialog
 *   - 软删除按钮 → HQ 与含活跃 Campus 不可删
 */

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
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
import { OrganizationFormDialog, type OrganizationRow } from "./_components/organization-form-dialog";

export default function FranchiseOrganizationsPage() {
  const router = useRouter();
  const [orgs, setOrgs] = useState<OrganizationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingOrg, setEditingOrg] = useState<OrganizationRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<OrganizationRow | null>(null);
  const { mutate } = useMutation();

  const loadOrgs = useCallback(() => {
    setLoading(true);
    fetch("/api/organizations")
      .then((r) => r.json())
      .then((json) => { if (json.success) setOrgs(json.data); })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { loadOrgs(); }, [loadOrgs]);

  function openCreate() { setEditingOrg(null); setDialogOpen(true); }
  function openEdit(e: React.MouseEvent, o: OrganizationRow) {
    e.stopPropagation();
    setEditingOrg(o); setDialogOpen(true);
  }
  function openDetail(o: OrganizationRow) {
    router.push(`/admin/franchise/organizations/${o.id}`);
  }
  function openDelete(e: React.MouseEvent, o: OrganizationRow) {
    e.stopPropagation();
    setDeleteTarget(o);
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const result = await mutate(`/api/organizations?id=${deleteTarget.id}`, "DELETE");
    if (!result) return;
    toast.success("加盟商已删除");
    setDeleteTarget(null);
    loadOrgs();
  }

  return (
    <div className="h-full flex flex-col gap-4 p-6">
      <div className="shrink-0 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">加盟商管理</h1>
          <p className="text-sm text-muted-foreground mt-1">
            管理总部直营（HQ）与加盟商主体。点击行进入详情页管理成员、校区、加盟协议。
          </p>
        </div>
        <Button onClick={openCreate}>新增加盟商</Button>
      </div>

      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : (
        <div className="rounded-lg border flex-1 min-h-0 overflow-y-auto" style={{ maxHeight: "calc(100vh - 240px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>编号</TableHead>
                <TableHead>名称</TableHead>
                <TableHead>类型</TableHead>
                <TableHead>状态</TableHead>
                <TableHead className="text-center">校区数</TableHead>
                <TableHead className="text-center">关联用户</TableHead>
                <TableHead>加盟期间</TableHead>
                <TableHead>BD 对接</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {orgs.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="p-0">
                    <EmptyState size="sm" icon={Building2} title="暂无加盟商" description="点击右上角「新增加盟商」开始" />
                  </TableCell>
                </TableRow>
              ) : orgs.map((o) => (
                <TableRow
                  key={o.id}
                  onClick={() => openDetail(o)}
                  className="cursor-pointer hover:bg-muted/50"
                >
                  <TableCell className="font-mono text-xs">{o.code}</TableCell>
                  <TableCell className="font-medium">{o.name}</TableCell>
                  <TableCell>
                    <Badge variant={o.type === "direct" ? "default" : "secondary"}>
                      {o.type === "direct" ? "直营总部" : "加盟商"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant={o.status === 1 ? "default" : "outline"}>
                      {o.status === 1 ? "活跃" : "停用"}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-center">{o._count?.campuses ?? 0}</TableCell>
                  <TableCell className="text-center">{o._count?.users ?? 0}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {o.joinedAt ? new Date(o.joinedAt).toISOString().slice(0, 10) : "—"}
                    {o.expiresAt ? ` ~ ${new Date(o.expiresAt).toISOString().slice(0, 10)}` : ""}
                  </TableCell>
                  <TableCell>{o.bdManager?.nickname ?? "—"}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex gap-2 justify-end" onClick={(e) => e.stopPropagation()}>
                      <Button size="sm" variant="outline" onClick={(e) => openEdit(e, o)}>编辑</Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={o.code === "HQ" || (o._count?.campuses ?? 0) > 0}
                        onClick={(e) => openDelete(e, o)}
                        title={
                          o.code === "HQ"
                            ? "HQ 总部不可删"
                            : (o._count?.campuses ?? 0) > 0
                            ? "该加盟商下仍有校区"
                            : "软删除"
                        }
                      >
                        删除
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <OrganizationFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        org={editingOrg}
        onSuccess={() => { setDialogOpen(false); loadOrgs(); }}
      />

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除「{deleteTarget?.name}」？</AlertDialogTitle>
            <AlertDialogDescription>
              软删除后该加盟商所有数据将不可访问；如有遗漏数据请先转移校区。此操作不可撤销。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete}>确认删除</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
