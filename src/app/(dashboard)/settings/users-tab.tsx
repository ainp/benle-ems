"use client";
import { Users, SearchX } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";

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
import {
  Popover, PopoverTrigger, PopoverContent,
} from "@/components/ui/popover";
import { usePaginatedFetch, useMutation } from "@/hooks/use-fetch";
import { useAuth } from "@/hooks/use-auth";
import { toast } from "sonner";
import type { UserRow, RoleRow, CampusRow } from "./settings-types";
import { UserFormDialog } from "./user-form-dialog";
import { UserTransferWizard } from "./user-transfer-wizard";

// 状态是两个独立维度，分开筛选：
// 在职状态（deletedAt：是否还是员工）
const EMPLOYMENT_OPTIONS = [
  { value: "onboard", label: "在职" },
  { value: "left", label: "离职" },
  { value: "all", label: "全部" },
] as const;
// 账号状态（status：账号能否登录）
const ACCOUNT_OPTIONS = [
  { value: "all", label: "全部账号" },
  { value: "active", label: "启用" },
  { value: "disabled", label: "停用" },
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
  const [employmentFilter, setEmploymentFilter] = useState<string>("onboard");
  const [accountFilter, setAccountFilter] = useState<string>("all");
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
    const params = new URLSearchParams({ page: String(page), pageSize: "20", employment: employmentFilter, account: accountFilter });
    const kw = debouncedKeyword.trim();
    if (kw) params.set("keyword", kw);
    if (roleCode !== ALL) params.set("roleCode", roleCode);
    if (campusFilter !== ALL) params.set("campusId", campusFilter);
    fetchData(`/api/users?${params.toString()}`);
  }, [page, employmentFilter, accountFilter, debouncedKeyword, roleCode, campusFilter, fetchData]);

  useEffect(() => { loadUsers(); }, [loadUsers]);

  // 高亮行自动滚动到可视区
  useEffect(() => {
    if (highlightUserId && highlightRowRef.current) {
      highlightRowRef.current.scrollIntoView({ block: "center", behavior: "smooth" });
    }
  }, [highlightUserId, users]);

  function openCreate() { setEditingUser(null); setDialogOpen(true); }
  function openEdit(u: UserRow) { setEditingUser(u); setDialogOpen(true); }

  // 账号启停切换（status：1=启用 0=停用），仅影响能否登录，不动在职状态
  async function handleSetStatus(u: UserRow, status: 0 | 1) {
    const result = await mutate("/api/users", "PUT", { id: u.id, status });
    if (result) { toast.success(status === 1 ? "已启用账号" : "已停用账号"); loadUsers(); }
    else toast.error(lastErrorRef.current ?? "操作失败");
  }

  const hasActiveFilter = debouncedKeyword.trim() !== "" || roleCode !== ALL || campusFilter !== ALL
    || employmentFilter !== "onboard" || accountFilter !== "all";
  function resetFilters() {
    setInputKeyword(""); setDebouncedKeyword("");
    setRoleCode(ALL); setCampusFilter(ALL);
    setEmploymentFilter("onboard"); setAccountFilter("all");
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
        <Select value={employmentFilter} onValueChange={(v) => { setEmploymentFilter(v); setPage(1); }}>
          <SelectTrigger className="h-9 w-28"><SelectValue placeholder="在职状态" /></SelectTrigger>
          <SelectContent>
            {EMPLOYMENT_OPTIONS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={accountFilter} onValueChange={(v) => { setAccountFilter(v); setPage(1); }}>
          <SelectTrigger className="h-9 w-28"><SelectValue placeholder="账号状态" /></SelectTrigger>
          <SelectContent>
            {ACCOUNT_OPTIONS.map((s) => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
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
        <div className="rounded-lg border flex-1 min-h-0 overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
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
                <TableRow><TableCell colSpan={8} className="p-0"><EmptyState size="sm" icon={hasActiveFilter ? SearchX : Users} title={hasActiveFilter ? "没有符合条件的用户" : "暂无用户"} description={hasActiveFilter ? "试试调整筛选条件" : undefined} /></TableCell></TableRow>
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
                    <BadgeGroup
                      items={u.userRoles.map((ur) => ({ id: ur.role.id, name: ur.role.name }))}
                      variant="outline"
                      emptyText="无"
                    />
                  </TableCell>
                  <TableCell>
                    {/* 隶属总部（UserOrganization 含 HQ）→ 显示「总部」徽标，替代一长串直营校区名；
                        hover 仍可看到覆盖的校区。非总部用户照常展示其管理校区。 */}
                    {u.userOrganizations?.some((uo) => uo.organization.code === "HQ") ? (
                      <Badge
                        variant="default"
                        className="text-xs whitespace-nowrap"
                        title={u.userCampuses.map((uc) => uc.campus.name).join("、") || undefined}
                      >
                        总部
                      </Badge>
                    ) : (
                      <BadgeGroup
                        items={u.userCampuses.map((uc) => ({ id: uc.campus.id, name: uc.campus.name }))}
                        variant="secondary"
                        emptyText="-"
                      />
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant={u.wechatMpOpenId ? "default" : "secondary"} className="text-xs">
                      {u.wechatMpOpenId ? "已绑定" : "未绑定"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {/* 状态列只展示「当前状态」，不再把启用动作伪装成状态：深色=启用、浅灰=停用，一眼可辨 */}
                    <div className="flex flex-col items-start gap-1">
                      <Badge variant={u.status === 1 ? "default" : "secondary"} className="text-xs">
                        {u.status === 1 ? "启用" : "停用"}
                      </Badge>
                      {u.deletedAt && (
                        <Badge variant="outline" className="text-xs border-amber-300 text-amber-600">已离职</Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex gap-1 flex-wrap">
                      {canEditUser(u) && <Button variant="ghost" size="sm" onClick={() => openEdit(u)}>编辑</Button>}
                      {/* 账号启停切换：仅在职、非自己；启停只影响能否登录，不改在职状态 */}
                      {canEditUser(u) && !u.deletedAt && u.id !== session?.user?.id && (
                        u.status === 1 ? (
                          <Button variant="ghost" size="sm" className="text-amber-600 hover:text-amber-600"
                            onClick={() => handleSetStatus(u, 0)}>停用</Button>
                        ) : (
                          <Button variant="ghost" size="sm" className="text-primary"
                            onClick={() => handleSetStatus(u, 1)}>启用</Button>
                        )
                      )}
                      {/* 转岗 / 离职：仅对未离职用户开放（守卫用 !deletedAt，不再用 status===1 当在职代理，否则停用的人无法被标离职）*/}
                      {canDeleteUser(u) && !u.deletedAt && (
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

// 角色 / 校区列折叠展示：单行只显示前 maxVisible 个 badge，其余收成「+N」徽标，
// 确保多校区用户不会把整行撑高、表格行高保持统一。
// 「+N」用可聚焦 button 触发 Popover：点击（触屏）、Enter/Space（键盘）、hover（鼠标）
// 三种输入都能展开全部，满足无障碍要求（不只依赖鼠标悬停）。
function BadgeGroup({
  items,
  variant,
  maxVisible = 2,
  emptyText = "-",
}: {
  items: { id: string; name: string }[];
  variant: "secondary" | "outline";
  maxVisible?: number;
  emptyText?: string;
}) {
  const [open, setOpen] = useState(false);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelClose = () => { if (closeTimer.current) clearTimeout(closeTimer.current); };
  const scheduleClose = () => { cancelClose(); closeTimer.current = setTimeout(() => setOpen(false), 120); };
  useEffect(() => () => cancelClose(), []);

  if (items.length === 0) {
    return <span className="text-xs text-muted-foreground">{emptyText}</span>;
  }
  const visible = items.slice(0, maxVisible);
  const hiddenCount = items.length - visible.length;
  return (
    <div className="flex items-center gap-1">
      {visible.map((it) => (
        <Badge key={it.id} variant={variant} className="text-xs whitespace-nowrap">{it.name}</Badge>
      ))}
      {hiddenCount > 0 && (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={`另有 ${hiddenCount} 个，展开查看全部`}
              onMouseEnter={() => { cancelClose(); setOpen(true); }}
              onMouseLeave={scheduleClose}
              className="inline-flex items-center whitespace-nowrap rounded-md border bg-background px-2 py-0.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              +{hiddenCount}
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="w-auto max-w-xs p-2"
            onMouseEnter={cancelClose}
            onMouseLeave={scheduleClose}
          >
            <div className="flex flex-wrap gap-1">
              {items.map((it) => (
                <Badge key={it.id} variant={variant} className="text-xs">{it.name}</Badge>
              ))}
            </div>
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}
