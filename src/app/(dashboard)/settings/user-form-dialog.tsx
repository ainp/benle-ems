"use client";

import { useEffect, useState, useRef, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { useMutation } from "@/hooks/use-fetch";
import { useAuth } from "@/hooks/use-auth";
import { toast } from "sonner";
import type { UserRow, RoleRow, CampusRow } from "./settings-types";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingUser: UserRow | null;
  onSuccess: () => void;
}

const MANAGEMENT_ROLES = ["super_admin", "campus_admin", "finance"];
const EXECUTION_ROLES = ["sales", "teacher", "receptionist"];
const SINGLE_CAMPUS_ROLES = ["sales", "receptionist"]; // 教师可多校区
const ALLOWED_ROLE_CODES = ["sales", "teacher", "receptionist"];

export function UserFormDialog({ open, onOpenChange, editingUser, onSuccess }: Props) {
  const [formNickname, setFormNickname] = useState("");
  const [formUsername, setFormUsername] = useState("");
  const [formPassword, setFormPassword] = useState("");
  const [formMobile, setFormMobile] = useState("");
  const [formRoleIds, setFormRoleIds] = useState<string[]>([]);
  const [formCampusIds, setFormCampusIds] = useState<string[]>([]);
  // 隶属总部（仅新增 + 选超管时可勾）：勾上则挂 UserOrganization{HQ, hq_admin}，列表显示「总部」
  const [belongToHq, setBelongToHq] = useState(false);
  const [allRoles, setAllRoles] = useState<RoleRow[]>([]);
  const [allCampuses, setAllCampuses] = useState<CampusRow[]>([]);
  const [qrcodeUrl, setQrcodeUrl] = useState<string | null>(null);
  const [qrcodeLoading, setQrcodeLoading] = useState(false);
  const [wechatBound, setWechatBound] = useState(false);
  // 新增用户后保存 ID，用于微信绑定（不关闭弹窗）
  const [createdUserId, setCreatedUserId] = useState<string | null>(null);
  const pollTimerRef = useRef<NodeJS.Timeout | null>(null);
  const { mutate, lastErrorRef } = useMutation();
  const { isSuperAdmin: isSuper, campusIds } = useAuth();

  // 当前可绑定的用户 ID（编辑模式用 editingUser.id，新增模式用 createdUserId）
  const bindableUserId = editingUser?.id || createdUserId;

  // 字典懒加载：仅弹窗打开时才拉取，且只拉一次
  const dictLoadedRef = useRef(false);
  useEffect(() => {
    if (!open || dictLoadedRef.current) return;
    dictLoadedRef.current = true;
    fetch("/api/roles").then((r) => r.json()).then((j) => { if (j.success) setAllRoles(j.data); }).catch(() => {});
    fetch("/api/campuses").then((r) => r.json()).then((j) => { if (j.success) setAllCampuses(j.data); }).catch(() => {});
  }, [open]);

  // 弹窗关闭时清理轮询
  useEffect(() => {
    if (!open && pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, [open]);

  useEffect(() => {
    if (open && editingUser) {
      setFormNickname(editingUser.nickname); setFormUsername(editingUser.username);
      setFormPassword(""); setFormMobile(editingUser.mobile || "");
      setFormRoleIds(editingUser.userRoles.map((ur) => ur.role.id));
      setFormCampusIds(editingUser.userCampuses.map((uc) => uc.campus.id));
      // 隶属总部回显：检测是否挂了 UserOrganization{HQ, hq_admin}（与列表「总部」徽标同源）
      setBelongToHq(
        editingUser.userOrganizations?.some(
          (uo) => uo.organization.code === "HQ" && uo.scopeRole === "hq_admin",
        ) ?? false,
      );
      setWechatBound(!!editingUser.wechatMpOpenId);
      setQrcodeUrl(null);
    } else if (open) {
      setFormNickname(""); setFormUsername(""); setFormPassword("abc123");
      setFormMobile(""); setFormRoleIds([]);
      // 非超管只有一个校区时，自动勾选该校区；其他情况留空让用户选择
      setFormCampusIds(!isSuper && campusIds.length === 1 ? [campusIds[0]] : []);
      setBelongToHq(false);
      setWechatBound(false); setQrcodeUrl(null); setCreatedUserId(null);
    }
  }, [open, editingUser, isSuper, campusIds]);

  const selectedRoleCodes = allRoles.filter((r) => formRoleIds.includes(r.id)).map((r) => r.code);
  const hasManagement = selectedRoleCodes.some((code) => MANAGEMENT_ROLES.includes(code));
  const hasExecution = selectedRoleCodes.some((code) => EXECUTION_ROLES.includes(code));
  // super_admin 自动跨所有校区，不需要 userCampuses 关联
  const isSuperAdminRole = selectedRoleCodes.includes("super_admin");
  // 教师可多校区，仅 sales/receptionist 限制单校区
  const isSingleCampus = hasExecution && !hasManagement
    && selectedRoleCodes.some((code) => SINGLE_CAMPUS_ROLES.includes(code))
    && !selectedRoleCodes.includes("teacher");

  function isRoleDisabled(roleCode: string): boolean {
    if (selectedRoleCodes.length === 0) return false;
    if (hasManagement && EXECUTION_ROLES.includes(roleCode)) return true;
    if (hasExecution && MANAGEMENT_ROLES.includes(roleCode)) return true;
    return false;
  }

  function toggleRole(roleId: string) {
    setFormRoleIds((prev) => {
      const next = prev.includes(roleId) ? prev.filter((id) => id !== roleId) : [...prev, roleId];
      const nextCodes = allRoles.filter((r) => next.includes(r.id)).map((r) => r.code);
      // 教师可多校区，仅 sales/receptionist 限制单校区
      const willBeSingle = nextCodes.length > 0
        && nextCodes.some((code) => SINGLE_CAMPUS_ROLES.includes(code))
        && !nextCodes.includes("teacher")
        && !nextCodes.some((code) => MANAGEMENT_ROLES.includes(code));
      if (willBeSingle && formCampusIds.length > 1) setFormCampusIds([formCampusIds[0]]);
      return next;
    });
  }

  function toggleCampus(cId: string) {
    if (isSingleCampus) {
      setFormCampusIds((prev) => prev.includes(cId) ? [] : [cId]);
    } else {
      setFormCampusIds((prev) => prev.includes(cId) ? prev.filter((id) => id !== cId) : [...prev, cId]);
    }
  }

  // 新增模式下自动创建用户，返回 userId；编辑模式直接返回已有 ID
  const ensureUserCreated = useCallback(async (): Promise<string | null> => {
    if (bindableUserId) return bindableUserId;
    // 新增模式：先创建用户
    if (!formNickname.trim()) { toast.error("请先填写昵称"); return null; }
    if (!formUsername.trim()) { toast.error("请先填写登录名"); return null; }
    if (!formPassword.trim() || formPassword.trim().length < 6) {
      toast.error("请设置初始密码（至少6位）"); return null;
    }
    if (formRoleIds.length === 0) { toast.error("请至少选择一个角色"); return null; }
    if (!isSuperAdminRole && formCampusIds.length === 0) { toast.error("请至少选择一个管理校区"); return null; }
    const body: Record<string, unknown> = {
      nickname: formNickname.trim(), username: formUsername.trim(),
      mobile: formMobile.trim() || undefined,
      roleIds: formRoleIds,
      // super_admin 自动跨所有校区，campusIds 传 [] 让后端清空 userCampuses
      campusIds: isSuperAdminRole ? [] : formCampusIds,
      password: formPassword.trim(),
    };
    if (!isSuperAdminRole && formCampusIds.length > 0) body.campusId = formCampusIds[0];
    if (belongToHq && isSuperAdminRole) body.hqScopeRole = "hq_admin";
    const result = await mutate("/api/users", "POST", body) as { id?: string } | null;
    if (result?.id) {
      setCreatedUserId(result.id);
      toast.success("用户已创建");
      onSuccess();
      return result.id;
    }
    toast.error("创建用户失败");
    return null;
  }, [bindableUserId, formNickname, formUsername, formPassword, formMobile, formRoleIds, formCampusIds, belongToHq, isSuperAdminRole, mutate, onSuccess]);

  // 生成绑定二维码并启动轮询
  const handleGenerateQrcode = useCallback(async () => {
    setQrcodeLoading(true);
    try {
      const userId = await ensureUserCreated();
      if (!userId) return;
      const res = await fetch("/api/wechat/bind-qrcode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId }),
      });
      const json = await res.json();
      if (json.success && json.data?.qrcodeUrl) {
        setQrcodeUrl(json.data.qrcodeUrl);
        // 启动轮询绑定状态（5秒间隔）
        if (pollTimerRef.current) clearInterval(pollTimerRef.current);
        pollTimerRef.current = setInterval(async () => {
          try {
            const statusRes = await fetch(`/api/wechat/bind-status?userId=${userId}`);
            const statusJson = await statusRes.json();
            if (statusJson.success && statusJson.data?.hasMpBind) {
              setWechatBound(true);
              setQrcodeUrl(null);
              if (pollTimerRef.current) clearInterval(pollTimerRef.current);
              pollTimerRef.current = null;
              toast.success("微信绑定成功");
              onSuccess();
            }
          } catch { /* 忽略轮询错误 */ }
        }, 5000);
      } else {
        toast.error(json.error?.message || "生成二维码失败");
      }
    } catch {
      toast.error("生成二维码失败");
    } finally {
      setQrcodeLoading(false);
    }
  }, [ensureUserCreated, onSuccess]);

  // 解绑微信
  async function handleUnbindWechat() {
    if (!bindableUserId) return;
    const res = await fetch("/api/wechat/unbind", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: bindableUserId }),
    });
    const json = await res.json();
    if (json.success) {
      setWechatBound(false);
      toast.success("解绑成功");
      onSuccess();
    } else {
      toast.error("解绑失败");
    }
  }

  async function handleSubmit() {
    if (!formNickname.trim()) { toast.error("请输入昵称"); return; }
    if (!formUsername.trim()) { toast.error("请输入登录名"); return; }
    if (formRoleIds.length === 0) { toast.error("请至少选择一个角色"); return; }
    if (!isSuperAdminRole && formCampusIds.length === 0) { toast.error("请至少选择一个管理校区"); return; }
    const body: Record<string, unknown> = {
      nickname: formNickname.trim(), username: formUsername.trim(),
      mobile: formMobile.trim() || undefined,
      roleIds: formRoleIds,
      // super_admin 自动跨所有校区，campusIds 传 [] 让后端清空 userCampuses
      campusIds: isSuperAdminRole ? [] : formCampusIds,
    };
    if (formPassword.trim()) body.password = formPassword.trim();
    if (!isSuperAdminRole && formCampusIds.length > 0) body.campusId = formCampusIds[0];
    if (editingUser || createdUserId) {
      const id = editingUser?.id || createdUserId;
      // 隶属总部显式同步：操作者为超管 + 目标为超管角色时，勾上挂 hq_admin、取消发 null 收回。
      // 非超管角色不发 hqScopeRole（undefined），交由 service 的「角色降级自动收回」兜底。
      if (isSuper && isSuperAdminRole) body.hqScopeRole = belongToHq ? "hq_admin" : null;
      const result = await mutate("/api/users", "PUT", { id, ...body });
      if (result) { toast.success("用户更新成功"); onOpenChange(false); onSuccess(); }
      else toast.error(lastErrorRef.current ?? "更新失败");
    } else {
      if (belongToHq && isSuperAdminRole) body.hqScopeRole = "hq_admin";
      const result = await mutate("/api/users", "POST", body) as { id?: string } | null;
      if (result?.id) {
        toast.success("用户创建成功");
        onOpenChange(false); onSuccess();
      } else if (!result) {
        toast.error(lastErrorRef.current ?? "创建失败");
      }
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{editingUser ? "编辑用户" : "新增用户"}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <label className="text-sm font-medium">昵称 *</label>
            <Input value={formNickname} onChange={(e) => setFormNickname(e.target.value)} placeholder="用户显示名称" />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">登录名 *</label>
            <Input value={formUsername} onChange={(e) => setFormUsername(e.target.value)} placeholder="用于登录系统" disabled={editingUser?.username === "admin"} />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">{editingUser ? "新密码（留空则不修改）" : "初始密码 *（至少6位）"}</label>
            <Input type="password" value={formPassword} onChange={(e) => setFormPassword(e.target.value)} placeholder={editingUser ? "不修改请留空" : "默认 abc123，登录后强制修改"} />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">手机号</label>
            <Input value={formMobile} onChange={(e) => setFormMobile(e.target.value)} />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">角色 *</label>
            {(hasManagement || hasExecution) && (
              <p className="text-xs text-muted-foreground">
                {hasManagement ? "已选管理层角色，不可同时选执行层（课程顾问/教师/前台）" : "已选执行层角色，不可同时选管理层（超管/校区管理员/财务）"}
              </p>
            )}
            <div className="grid grid-cols-2 gap-2">
              {allRoles.filter((role) => isSuper || ALLOWED_ROLE_CODES.includes(role.code)).map((role) => {
                // 已勾选的角色永远可取消：互斥逻辑只拦「新增冲突角色」，不锁「移除已有角色」。
                // 否则旧系统迁移的混合角色用户（管理层+执行层并存）会因全 checkbox 命中禁用条件而死锁，无法修改权限。
                const disabled = !formRoleIds.includes(role.id) && isRoleDisabled(role.code);
                return (
                  <label key={role.id} className={`flex items-center gap-2 text-sm ${disabled ? "opacity-40 cursor-not-allowed" : "cursor-pointer"}`}>
                    <Checkbox checked={formRoleIds.includes(role.id)} onCheckedChange={() => toggleRole(role.id)} disabled={disabled} />
                    {role.name}
                  </label>
                );
              })}
            </div>
          </div>
          {isSuperAdminRole ? (
            <div className="space-y-2">
              <label className="text-sm font-medium">管理校区</label>
              <div className="rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground">
                超级管理员自动管理所有校区，无需单独选择
              </div>
              {/* 隶属总部：新增 + 编辑都可设（机构级提权，仅当前操作者为超管时可见，后端再次守卫仅 super_admin）。
                  编辑态勾上=挂 hq_admin，取消=收回，与新增对称。 */}
              {isSuper && (
                <label className="flex items-start gap-2 text-sm cursor-pointer rounded-md border border-dashed p-3">
                  <Checkbox checked={belongToHq} onCheckedChange={(v) => setBelongToHq(!!v)} className="mt-0.5" />
                  <span>
                    隶属总部
                    <span className="block text-xs text-muted-foreground mt-0.5">
                      作为总部超级管理员，用户列表「管理校区」列显示「总部」
                    </span>
                  </span>
                </label>
              )}
            </div>
          ) : (
            <div className="space-y-2">
              <label className="text-sm font-medium">管理校区 *{isSingleCampus ? "（该角色仅可选一个校区）" : "（可多选）"}</label>
              <div className="grid grid-cols-2 gap-2">
                {allCampuses.filter((campus) => isSuper || campusIds.includes(campus.id)).map((campus) => (
                  <label key={campus.id} className="flex items-center gap-2 text-sm cursor-pointer">
                    <Checkbox checked={formCampusIds.includes(campus.id)} onCheckedChange={() => toggleCampus(campus.id)} />
                    {campus.name}
                  </label>
                ))}
              </div>
            </div>
          )}
          {/* 微信绑定区域（始终显示） */}
          <div className="space-y-2">
            <label className="text-sm font-medium">微信绑定</label>
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Badge variant={wechatBound ? "default" : "secondary"} className="text-xs">
                  {wechatBound ? "已绑定" : "未绑定"}
                </Badge>
                {wechatBound ? (
                  <>
                    <Button variant="outline" size="sm" onClick={handleGenerateQrcode} disabled={qrcodeLoading}>
                      {qrcodeLoading ? "生成中..." : "换绑"}
                    </Button>
                    <Button variant="ghost" size="sm" className="text-destructive" onClick={handleUnbindWechat}>
                      解绑
                    </Button>
                  </>
                ) : (
                  <Button variant="outline" size="sm" onClick={handleGenerateQrcode} disabled={qrcodeLoading}>
                    {qrcodeLoading ? "生成中..." : "绑定微信"}
                  </Button>
                )}
              </div>
              {qrcodeUrl && (
                <div className="flex flex-col items-center gap-2 p-4 border rounded-md bg-muted/30">
                  <p className="text-xs text-muted-foreground">请使用微信扫描下方二维码关注并绑定</p>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={qrcodeUrl} alt="绑定二维码" className="w-48 h-48" />
                  <p className="text-xs text-muted-foreground">扫码后将自动完成绑定</p>
                </div>
              )}
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleSubmit}>{editingUser || createdUserId ? "保存" : "创建"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
