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
import { usePaginatedFetch, useMutation } from "@/hooks/use-fetch";
import { useAuth } from "@/hooks/use-auth";
import { toast } from "sonner";
import type { UserRow } from "./settings-types";
import { UserFormDialog } from "./user-form-dialog";

export function UsersTab() {
  const { data: users, total, loading, fetchData } = usePaginatedFetch<UserRow>();
  const [page, setPage] = useState(1);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UserRow | null>(null);
  const { mutate } = useMutation();
  const { roles, campusIds, isSuperAdmin: isSuper, session } = useAuth();
  const isCampusAdmin = roles.includes("campus_admin");
  const ALLOWED_ROLE_CODES = ["sales", "teacher", "receptionist"];

  function canEditUser(target: UserRow): boolean {
    if (isSuper) return true;
    if (!isCampusAdmin) return false;
    return target.userRoles.every((ur) => ALLOWED_ROLE_CODES.includes(ur.role.code));
  }

  function canDeleteUser(target: UserRow): boolean {
    if (!isSuper && !isCampusAdmin) return false;
    if (target.id === session?.user?.id) return false;
    if (isSuper) return true;
    if (!target.userRoles.every((ur) => ALLOWED_ROLE_CODES.includes(ur.role.code))) return false;
    const targetCampusIds = target.userCampuses.map((uc) => uc.campus.id);
    return targetCampusIds.length > 0 && targetCampusIds.every((cId) => campusIds.includes(cId));
  }

  const loadUsers = useCallback(() => {
    fetchData(`/api/users?page=${page}&pageSize=20`);
  }, [page, fetchData]);

  useEffect(() => { loadUsers(); }, [loadUsers]);

  function openCreate() { setEditingUser(null); setDialogOpen(true); }
  function openEdit(u: UserRow) { setEditingUser(u); setDialogOpen(true); }

  async function handleDelete() {
    if (!deleteTarget) return;
    const result = await mutate(`/api/users?id=${deleteTarget.id}`, "DELETE");
    if (result) { toast.success("用户已删除"); setDeleteTarget(null); loadUsers(); }
    else toast.error("删除失败");
  }

  return (
    <div className="h-full flex flex-col gap-4">
      <div className="shrink-0 flex justify-between items-center">
        <p className="text-sm text-muted-foreground">共 {total} 位用户</p>
        <Button size="sm" onClick={openCreate}>新增用户</Button>
      </div>
      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : (
        <div className="rounded-md border flex-1 min-h-0 overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>昵称</TableHead>
                <TableHead>登录名</TableHead>
                <TableHead>手机号</TableHead>
                <TableHead>角色</TableHead>
                <TableHead>管理校区</TableHead>
                <TableHead>微信</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.length === 0 ? (
                <TableRow><TableCell colSpan={8} className="text-center py-8 text-muted-foreground">暂无用户</TableCell></TableRow>
              ) : users.map((u) => (
                <TableRow key={u.id}>
                  <TableCell className="font-medium">{u.nickname}</TableCell>
                  <TableCell className="font-mono text-xs">{u.username}</TableCell>
                  <TableCell>{u.mobile ?? "-"}</TableCell>
                  <TableCell>
                    <div className="flex gap-1 flex-wrap">
                      {u.userRoles.map((ur) => <Badge key={ur.role.id} variant="outline" className="text-xs">{ur.role.name}</Badge>)}
                      {u.userRoles.length === 0 && <span className="text-xs text-muted-foreground">无</span>}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex gap-1 flex-wrap">
                      {u.userCampuses.map((uc) => <Badge key={uc.campus.id} variant="secondary" className="text-xs">{uc.campus.name}</Badge>)}
                      {u.userCampuses.length === 0 && <span className="text-xs text-muted-foreground">-</span>}
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant={u.wechatMpOpenId ? "default" : "secondary"} className="text-xs">
                      {u.wechatMpOpenId ? "已绑定" : "未绑定"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {canEditUser(u) ? (
                      <Button variant={u.status === 1 ? "outline" : "default"} size="sm" className="text-xs h-6 px-2"
                        disabled={u.id === session?.user?.id}
                        onClick={async () => {
                          const newStatus = u.status === 1 ? 0 : 1;
                          const result = await mutate("/api/users", "PUT", { id: u.id, status: newStatus });
                          if (result) { toast.success(newStatus === 1 ? "已启用" : "已停用"); loadUsers(); }
                          else toast.error("操作失败");
                        }}>
                        {u.status === 1 ? "停用" : "启用"}
                      </Button>
                    ) : (
                      <Badge variant={u.status === 1 ? "default" : "secondary"}>{u.status === 1 ? "启用" : "停用"}</Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex gap-1">
                      {canEditUser(u) && <Button variant="ghost" size="sm" onClick={() => openEdit(u)}>编辑</Button>}
                      {canDeleteUser(u) && <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setDeleteTarget(u)}>删除</Button>}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {total > 20 && (
        <div className="shrink-0 flex justify-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>上一页</Button>
          <span className="text-sm text-muted-foreground leading-8">{page} / {Math.ceil(total / 20)}</span>
          <Button variant="outline" size="sm" disabled={page >= Math.ceil(total / 20)} onClick={() => setPage((p) => p + 1)}>下一页</Button>
        </div>
      )}

      <UserFormDialog open={dialogOpen} onOpenChange={setDialogOpen} editingUser={editingUser} onSuccess={loadUsers} />

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除用户</AlertDialogTitle>
            <AlertDialogDescription>确定要删除用户「{deleteTarget?.nickname}」（{deleteTarget?.username}）吗？此操作不可撤销。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">删除</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
