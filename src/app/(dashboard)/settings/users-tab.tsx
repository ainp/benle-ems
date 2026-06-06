"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Select, SelectTrigger, SelectValue, SelectContent, SelectItem,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { usePaginatedFetch, useMutation } from "@/hooks/use-fetch";
import { useAuth } from "@/hooks/use-auth";
import { toast } from "sonner";
import type { UserRow, RoleRow, CampusRow } from "./settings-types";
import { UserFormDialog } from "./user-form-dialog";
import { UserTransferWizard } from "./user-transfer-wizard";

// 状态筛选哨兵 + 文案
const STATUS_OPTIONS = [
  { value: "onboard", label: "在职" },
  { value: "active", label: "启用" },
  { value: "disabled", label: "停用" },
  { value: "left", label: "离职" },
  { value: "all", label: "全部" },
] as const;
// 角色/校区「全部」哨兵（shadcn SelectItem 不允许空字符串 value）
const ALL = "__all__";

export function UsersTab({ highlightUserId, initialKeyword }: { highlightUserId?: string | null; initialKeyword?: string | null } = {}) {
  const { data: users, total, loading, fetchData } = usePaginatedFetch<UserRow>();
  const [page, setPage] = useState(1);
  const [inputKeyword, setInputKeyword] = useState(initialKeyword ?? "");
  const [debouncedKeyword, setDebouncedKeyword] = useState(initialKeyword ?? "");
  const [roleCode, setRoleCode] = useState<string>(ALL);
  const [campusFilter, setCampusFilter] = useState<string>(ALL);
  const [statusFilter, setStatusFilter] = useState<string>("onboard");
  const [allRoles, setAllRoles] = useState<RoleRow[]>([]);
  const [allCampuses, setAllCampuses] = useState<CampusRow[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<UserRow | null>(null);
  // 转岗 / 离职 向导目标（reassign = 仅业务转移，offboard = 离职 + 停用 + 解绑微信）
  const [transferTarget, setTransferTarget] = useState<{ user: UserRow; action: "reassign" | "offboard" } | null>(null);
  const { mutate, lastErrorRef } = useMutation();
  const { roles, campusIds, isSuperAdmin: isSuper, session } = useAuth();
  const isCampusAdmin = roles.includes("campus_admin");
  const ALLOWED_ROLE_CODES = ["sales", "teacher", "receptionist"];
  const highlightRowRef = useRef<HTMLTableRowElement | null>(null);

  // 角色 / 校区下拉数据源（与 user-form-dialog 一致）
  useEffect(() => {
    fetch("/api/roles").then((r) => r.json()).then((j) => { if (j.success) setAllRoles(j.data); }).catch(() => {});
    fetch("/api/campuses").then((r) => r.json()).then((j) => { if (j.success) setAllCampuses(j.data); }).catch(() => {});
  }, []);

  // 深链预填：⌘K 选员工跳转时带 q=<登录名>，同步到搜索框确保目标用户出现在结果
  useEffect(() => {
    if (initialKeyword != null) {
      setInputKeyword(initialKeyword);
      setDebouncedKeyword(initialKeyword);
      setPage(1);
    }
  }, [initialKeyword]);

  // 关键词防抖 300ms
  useEffect(() => {
    const t = setTimeout(() => { setDebouncedKeyword(inputKeyword); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [inputKeyword]);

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
    const params = new URLSearchParams({ page: String(page), pageSize: "20", status: statusFilter });
    const kw = debouncedKeyword.trim();
    if (kw) params.set("keyword", kw);
    if (roleCode !== ALL) params.set("roleCode", roleCode);
    if (campusFilter !== ALL) params.set("campusId", campusFilter);
    fetchData(`/api/users?${params.toString()}`);
  }, [page, statusFilter, debouncedKeyword, roleCode, campusFilter, fetchData]);

  useEffect(() => { loadUsers(); }, [loadUsers]);

  // 高亮行自动滚动到可视区
  useEffect(() => {
    if (highlightUserId && highlightRowRef.current) {
      highlightRowRef.current.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [highlightUserId, users]);

  function openCreate() { setEditingUser(null); setDialogOpen(true); }
  function openEdit(u: UserRow) { setEditingUser(u); setDialogOpen(true); }

  async function handleEnable(u: UserRow) {
    const result = await mutate("/api/users", "PUT", { id: u.id, status: 1 });
    if (result) { toast.success("已启用"); loadUsers(); }
    else toast.error(lastErrorRef.current ?? "启用失败");
  }

  const hasActiveFilter = debouncedKeyword.trim() !== "" || roleCode !== ALL || campusFilter !== ALL || statusFilter !== "onboard";
  function resetFilters() {
    setInputKeyword(""); setDebouncedKeyword("");
    setRoleCode(ALL); setCampusFilter(ALL); setStatusFilter("onboard");
    setPage(1);
  }

  return (
    <div className="h-full flex flex-col gap-4">
      {/* 工具栏：搜索 + 角色 + 校区 + 状态 */}
      <div className="shrink-0 flex flex-wrap items-center gap-2">
        <Input
          placeholder="搜索昵称 / 登录名 / 手机号"
          value={inputKeyword}
          onChange={(e) => setInputKeyword(e.target.value)}
          className="h-9 w-56"
        />
        <Select value={roleCode} onValueChange={(v) => { setRoleCode(v); setPage(1); }}>
          <SelectTrigger className="h-9 w-32"><SelectValue placeholder="角色" /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>全部角色</SelectItem>
            {allRoles.map((r) => <SelectItem key={r.id} value={r.code}>{r.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={campusFilter} onValueChange={(v) => { setCampusFilter(v); setPage(1); }}>
          <SelectTrigger className="h-9 w-40"><SelectValue placeholder="校区" /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>全部校区</SelectItem>
            {allCampuses.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setPage(1); }}>
          <SelectTrigger className="h-9 w-28"><SelectValue placeholder="状态" /></SelectTrigger>
          <SelectContent>
            {STATUS_OPTIONS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
          </SelectContent>
        </Select>
        {hasActiveFilter && (
          <Button variant="ghost" size="sm" onClick={resetFilters}>重置</Button>
        )}
        <p className="text-sm text-muted-foreground ml-1">共 {total} 位</p>
        <div className="ml-auto">
          <Button size="sm" onClick={openCreate}>新增用户</Button>
        </div>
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
                <TableRow><TableCell colSpan={8} className="text-center py-8 text-muted-foreground">{hasActiveFilter ? "没有符合条件的用户" : "暂无用户"}</TableCell></TableRow>
              ) : users.map((u) => {
                const isHighlight = highlightUserId === u.id;
                return (
                <TableRow
                  key={u.id}
                  ref={isHighlight ? highlightRowRef : undefined}
                  className={`${u.deletedAt ? "bg-muted/40" : ""} ${isHighlight ? "ring-2 ring-primary ring-inset bg-primary/5" : ""}`}
                >
                  <TableCell className="font-medium">
                    {u.deletedAt ? <span className="line-through text-muted-foreground">{u.nickname}</span> : u.nickname}
                    {u.deletedAt && (
                      <div className="text-xs text-amber-600 mt-0.5">
                        已离职{u.successor ? `，由 ${u.successor.nickname} 接手` : ""}
                      </div>
                    )}
                  </TableCell>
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
                    {canEditUser(u) && u.status === 0 ? (
                      <Button variant="default" size="sm" className="text-xs h-6 px-2"
                        disabled={u.id === session?.user?.id}
                        onClick={() => handleEnable(u)}>
                        启用
                      </Button>
                    ) : (
                      <Badge variant={u.status === 1 ? "default" : "secondary"}>{u.status === 1 ? "启用" : "停用"}</Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <div className="flex gap-1">
                      {canEditUser(u) && <Button variant="ghost" size="sm" onClick={() => openEdit(u)}>编辑</Button>}
                      {canDeleteUser(u) && u.status === 1 && (
                        <>
                          <Button variant="ghost" size="sm"
                            onClick={() => setTransferTarget({ user: u, action: "reassign" })}>
                            转岗
                          </Button>
                          <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive"
                            onClick={() => setTransferTarget({ user: u, action: "offboard" })}>
                            离职
                          </Button>
                        </>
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
      {total > 20 && (
        <div className="shrink-0 flex justify-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>上一页</Button>
          <span className="text-sm text-muted-foreground leading-8">{page} / {Math.ceil(total / 20)}</span>
          <Button variant="outline" size="sm" disabled={page >= Math.ceil(total / 20)} onClick={() => setPage((p) => p + 1)}>下一页</Button>
        </div>
      )}

      <UserFormDialog open={dialogOpen} onOpenChange={setDialogOpen} editingUser={editingUser} onSuccess={loadUsers} />

      <UserTransferWizard
        open={!!transferTarget}
        onOpenChange={(open) => { if (!open) setTransferTarget(null); }}
        user={transferTarget?.user ?? null}
        action={transferTarget?.action ?? "offboard"}
        onSuccess={loadUsers}
      />
    </div>
  );
}
