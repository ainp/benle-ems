"use client";

/**
 * 成员管理 tab — 当前 Organization 内的所有 UserOrganization 授权（M2.3 阶段 4）
 *
 * 复用现有 user-organization.service + UserOrganizationFormDialog（lockedOrg 模式）
 * 列表 API：GET /api/user-organizations?organizationId={orgId}
 *
 * scopeRole × org.type 互斥（service 层守卫）：
 *   HQ → 仅 hq_admin / hq_finance / hq_bd
 *   加盟商 → 仅 franchisee_owner / franchisee_admin
 * lockedOrg 模式下 dialog 自动按 org.type 过滤 scopeRole 选项
 */

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import { UserPlus } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import {
  UserOrganizationFormDialog,
  SCOPE_ROLE_LABELS,
  type UserOrganizationRow,
} from "../_components/user-organization-form-dialog";

// scopeRole → 中文名兜底（未知值回退原始字符串，避免空白）
const scopeRoleLabel = (v: string) => SCOPE_ROLE_LABELS[v] ?? v;

interface Props {
  orgId: string;
  orgType: string;
}

export function MembersTab({ orgId, orgType }: Props) {
  const [members, setMembers] = useState<UserOrganizationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [orgCode, setOrgCode] = useState<string>("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<UserOrganizationRow | null>(null);
  const [editTarget, setEditTarget] = useState<UserOrganizationRow | null>(null);
  const { mutate } = useMutation();

  const load = useCallback(() => {
    setLoading(true);
    fetch(`/api/user-organizations?organizationId=${orgId}`)
      .then((r) => r.json())
      .then((j) => {
        if (j.success) {
          setMembers(j.data);
          // 从第一条记录拿当前 org 的 code（用于 lockedOrg 模式的 scopeRole 过滤）
          if (j.data.length > 0 && j.data[0].organization?.code) {
            setOrgCode(j.data[0].organization.code);
          }
        }
      })
      .finally(() => setLoading(false));
  }, [orgId]);

  // 单独拉一次 org 详情（成员为空时也能拿到 code）
  useEffect(() => {
    if (orgCode) return;
    fetch(`/api/organizations/${orgId}`)
      .then((r) => r.json())
      .then((j) => { if (j.success) setOrgCode(j.data.code); });
  }, [orgId, orgCode]);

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
          {orgType === "direct"
            ? "总部仅可分配「总部运营总监 / 总部财务总监 / 总部加盟 BD 经理」角色"
            : "加盟商仅可分配「加盟商所有者 / 加盟商管理员」角色"}
        </p>
        <Button size="sm" onClick={() => setDialogOpen(true)}>
          <UserPlus className="h-4 w-4 mr-1" />
          新增成员
        </Button>
      </div>

      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : (
        <div className="rounded-lg border flex-1 min-h-0 overflow-y-auto" style={{ maxHeight: "calc(100vh - 360px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>用户</TableHead>
                <TableHead>登录名</TableHead>
                <TableHead>成员角色</TableHead>
                <TableHead>授权时间</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {members.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="p-0">
                    <EmptyState size="sm" icon={UserPlus} title="暂无成员" description="点击右上角「新增成员」开始授权" />
                  </TableCell>
                </TableRow>
              ) : members.map((m) => (
                <TableRow key={m.id}>
                  <TableCell className="font-medium">{m.user?.nickname ?? "（已删除）"}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{m.user?.username ?? "—"}</TableCell>
                  <TableCell><Badge variant="secondary" className="text-xs">{scopeRoleLabel(m.scopeRole)}</Badge></TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {new Date(m.createdAt).toISOString().slice(0, 10)}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-2">
                      <Button size="sm" variant="outline" onClick={() => setEditTarget(m)}>
                        编辑
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setDeleteTarget(m)}>
                        撤销
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {orgCode && (
        <UserOrganizationFormDialog
          open={dialogOpen}
          onOpenChange={setDialogOpen}
          onSuccess={() => { setDialogOpen(false); load(); }}
          lockedOrg={{
            id: orgId,
            code: orgCode,
            type: orgType as "direct" | "franchisee",
          }}
        />
      )}

      {orgCode && editTarget && (
        <UserOrganizationFormDialog
          open={!!editTarget}
          onOpenChange={(open) => { if (!open) setEditTarget(null); }}
          onSuccess={() => { setEditTarget(null); load(); }}
          lockedOrg={{
            id: orgId,
            code: orgCode,
            type: orgType as "direct" | "franchisee",
          }}
          editingMember={editTarget}
        />
      )}

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>撤销「{deleteTarget?.user?.nickname}」的授权？</AlertDialogTitle>
            <AlertDialogDescription>
              撤销后该用户立即失去「{deleteTarget ? scopeRoleLabel(deleteTarget.scopeRole) : ""}」权限。
              {deleteTarget?.organization?.code === "HQ" && deleteTarget?.scopeRole === "hq_admin"
                ? " 若这是总部运营总监的最后一条，操作会被拒绝。"
                : ""}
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
