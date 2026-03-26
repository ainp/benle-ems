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
const ALLOWED_ROLE_CODES = ["sales", "teacher", "receptionist"];

export function UserFormDialog({ open, onOpenChange, editingUser, onSuccess }: Props) {
  const [formNickname, setFormNickname] = useState("");
  const [formUsername, setFormUsername] = useState("");
  const [formPassword, setFormPassword] = useState("");
  const [formMobile, setFormMobile] = useState("");
  const [formRoleIds, setFormRoleIds] = useState<string[]>([]);
  const [formCampusIds, setFormCampusIds] = useState<string[]>([]);
  const [allRoles, setAllRoles] = useState<RoleRow[]>([]);
  const [allCampuses, setAllCampuses] = useState<CampusRow[]>([]);
  const [qrcodeUrl, setQrcodeUrl] = useState<string | null>(null);
  const [qrcodeLoading, setQrcodeLoading] = useState(false);
  const [wechatBound, setWechatBound] = useState(false);
  const pollTimerRef = useRef<NodeJS.Timeout | null>(null);
  const { mutate } = useMutation();
  const { isSuperAdmin: isSuper, campusIds } = useAuth();

  useEffect(() => {
    fetch("/api/roles").then((r) => r.json()).then((j) => { if (j.success) setAllRoles(j.data); }).catch(() => {});
    fetch("/api/campuses").then((r) => r.json()).then((j) => { if (j.success) setAllCampuses(j.data); }).catch(() => {});
  }, []);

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
      setWechatBound(!!editingUser.wechatMpOpenId);
      setQrcodeUrl(null);
    } else if (open) {
      setFormNickname(""); setFormUsername(""); setFormPassword("");
      setFormMobile(""); setFormRoleIds([]); setFormCampusIds([]);
      setWechatBound(false); setQrcodeUrl(null);
    }
  }, [open, editingUser]);

  const selectedRoleCodes = allRoles.filter((r) => formRoleIds.includes(r.id)).map((r) => r.code);
  const hasManagement = selectedRoleCodes.some((code) => MANAGEMENT_ROLES.includes(code));
  const hasExecution = selectedRoleCodes.some((code) => EXECUTION_ROLES.includes(code));
  const isSingleCampus = hasExecution && !hasManagement;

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
      const willBeSingle = nextCodes.length > 0
        && nextCodes.every((code) => EXECUTION_ROLES.includes(code))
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

  // 生成绑定二维码并启动轮询
  const handleGenerateQrcode = useCallback(async () => {
    if (!editingUser) return;
    setQrcodeLoading(true);
    try {
      const res = await fetch("/api/wechat/bind-qrcode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: editingUser.id }),
      });
      const json = await res.json();
      if (json.success && json.data?.qrcodeUrl) {
        setQrcodeUrl(json.data.qrcodeUrl);
        // 启动轮询绑定状态（5秒间隔）
        if (pollTimerRef.current) clearInterval(pollTimerRef.current);
        pollTimerRef.current = setInterval(async () => {
          try {
            const statusRes = await fetch(`/api/wechat/bind-status?userId=${editingUser.id}`);
            const statusJson = await statusRes.json();
            if (statusJson.success && statusJson.data?.hasMpBind) {
              setWechatBound(true);
              setQrcodeUrl(null);
              if (pollTimerRef.current) clearInterval(pollTimerRef.current);
              pollTimerRef.current = null;
              toast.success("微信绑定成功");
              onSuccess(); // 刷新列表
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
  }, [editingUser, onSuccess]);

  // 解绑微信
  async function handleUnbindWechat() {
    if (!editingUser) return;
    const res = await fetch("/api/wechat/unbind", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: editingUser.id }),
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
    const body: Record<string, unknown> = {
      nickname: formNickname.trim(), username: formUsername.trim(),
      mobile: formMobile.trim() || undefined,
      roleIds: formRoleIds, campusIds: formCampusIds,
    };
    if (formPassword.trim()) body.password = formPassword.trim();
    if (formCampusIds.length > 0) body.campusId = formCampusIds[0];
    if (editingUser) {
      const result = await mutate("/api/users", "PUT", { id: editingUser.id, ...body });
      if (result) { toast.success("用户更新成功"); onOpenChange(false); onSuccess(); } else toast.error("更新失败");
    } else {
      const result = await mutate("/api/users", "POST", body);
      if (result) { toast.success("用户创建成功"); onOpenChange(false); onSuccess(); } else toast.error("创建失败");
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
            <label className="text-sm font-medium">{editingUser ? "新密码（留空则不修改）" : "初始密码（留空默认 abc123）"}</label>
            <Input type="password" value={formPassword} onChange={(e) => setFormPassword(e.target.value)} placeholder={editingUser ? "不修改请留空" : "abc123"} />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">手机号</label>
            <Input value={formMobile} onChange={(e) => setFormMobile(e.target.value)} />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">角色</label>
            {(hasManagement || hasExecution) && (
              <p className="text-xs text-muted-foreground">
                {hasManagement ? "已选管理层角色，不可同时选执行层（课程顾问/教师/前台）" : "已选执行层角色，不可同时选管理层（超管/校区管理员/财务）"}
              </p>
            )}
            <div className="grid grid-cols-2 gap-2">
              {allRoles.filter((role) => isSuper || ALLOWED_ROLE_CODES.includes(role.code)).map((role) => {
                const disabled = isRoleDisabled(role.code);
                return (
                  <label key={role.id} className={`flex items-center gap-2 text-sm ${disabled ? "opacity-40 cursor-not-allowed" : "cursor-pointer"}`}>
                    <Checkbox checked={formRoleIds.includes(role.id)} onCheckedChange={() => toggleRole(role.id)} disabled={disabled} />
                    {role.name}
                  </label>
                );
              })}
            </div>
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium">管理校区{isSingleCampus ? "（该角色仅可选一个校区）" : ""}</label>
            <div className="grid grid-cols-2 gap-2">
              {allCampuses.filter((campus) => isSuper || campusIds.includes(campus.id)).map((campus) => (
                <label key={campus.id} className="flex items-center gap-2 text-sm cursor-pointer">
                  <Checkbox checked={formCampusIds.includes(campus.id)} onCheckedChange={() => toggleCampus(campus.id)} />
                  {campus.name}
                </label>
              ))}
            </div>
          </div>
          {/* 微信绑定区域（仅编辑时显示） */}
          {editingUser && (
            <div className="space-y-2">
              <label className="text-sm font-medium">微信绑定</label>
              {wechatBound ? (
                <div className="flex items-center gap-2">
                  <Badge variant="default" className="text-xs">已绑定</Badge>
                  <Button variant="outline" size="sm" onClick={handleUnbindWechat}>解除绑定</Button>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <Badge variant="secondary" className="text-xs">未绑定</Badge>
                    <Button variant="outline" size="sm" onClick={handleGenerateQrcode} disabled={qrcodeLoading}>
                      {qrcodeLoading ? "生成中..." : "生成绑定二维码"}
                    </Button>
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
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleSubmit}>{editingUser ? "保存" : "创建"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
