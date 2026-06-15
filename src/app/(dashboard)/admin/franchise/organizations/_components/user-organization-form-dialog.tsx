"use client";

import { useEffect, useState, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import { MemberUserSelect } from "./member-user-select";
import { SCOPE_ROLE_LABELS } from "@/lib/hq-scope-roles";

export interface UserOrganizationRow {
  id: string;
  userId: string;
  organizationId: string;
  scopeRole: string;
  createdAt: string;
  user?: { id: string; username: string; nickname: string; status: number; deletedAt: string | null };
  organization?: { id: string; code: string; name: string; type: "direct" | "franchisee"; status: number };
}

interface OrgOption { id: string; code: string; name: string; type: "direct" | "franchisee" }

const HQ_CODE = "HQ"; // hq_* scopeRole 仅能挂这一个主体（service 强校验）

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
  /**
   * 详情页 members tab 模式：锁定 organizationId，仅让选 user + scopeRole。
   * 若传入，将隐藏主体 picker 并自动按 org.type 过滤合法 scopeRole 选项。
   */
  lockedOrg?: { id: string; code: string; type: "direct" | "franchisee" };
  /** 编辑模式：传入则锁定 user + org，仅改 scopeRole，提交走 PUT */
  editingMember?: UserOrganizationRow | null;
}

// 组织域角色中文名单一来源已迁至 @/lib/hq-scope-roles；此处 re-export 保持既有 import 兼容
export { SCOPE_ROLE_LABELS };

const SCOPE_ROLES = [
  { value: "hq_admin", label: SCOPE_ROLE_LABELS.hq_admin, orgType: "direct" as const },
  { value: "hq_finance", label: SCOPE_ROLE_LABELS.hq_finance, orgType: "direct" as const },
  { value: "hq_bd", label: SCOPE_ROLE_LABELS.hq_bd, orgType: "direct" as const },
  { value: "franchisee_owner", label: SCOPE_ROLE_LABELS.franchisee_owner, orgType: "franchisee" as const },
  { value: "franchisee_admin", label: SCOPE_ROLE_LABELS.franchisee_admin, orgType: "franchisee" as const },
];

export function UserOrganizationFormDialog({ open, onOpenChange, onSuccess, lockedOrg, editingMember }: Props) {
  const [orgs, setOrgs] = useState<OrgOption[]>([]);
  const [userId, setUserId] = useState("");
  const [organizationId, setOrganizationId] = useState("");
  const [scopeRole, setScopeRole] = useState("");
  const { mutate } = useMutation();

  useEffect(() => {
    if (!open) return;
    // 编辑模式：锁定 user + org，预填 scopeRole（不拉 org 列表 / 不显示用户选择器）
    if (editingMember) {
      setUserId(editingMember.userId);
      setScopeRole(editingMember.scopeRole);
      setOrganizationId(editingMember.organizationId);
      return;
    }
    setUserId(""); setScopeRole("");
    // lockedOrg 模式：组织 id 锁死，无需拉 org 列表
    setOrganizationId(lockedOrg?.id ?? "");
    if (!lockedOrg) {
      fetch("/api/organizations")
        .then((r) => r.json())
        .then((j) => {
          if (j.success && Array.isArray(j.data)) {
            setOrgs(j.data.map((o: OrgOption) => ({ id: o.id, code: o.code, name: o.name, type: o.type })));
          }
        })
        .catch(() => {});
    }
  }, [open, lockedOrg, editingMember]);

  // scopeRole 决定可选 org 列表
  //   hq_*         → 仅 code='HQ' 的主体（type=direct 不充分，见 service 锁死注释）
  //   franchisee_* → 所有 type='franchisee' 主体
  const filteredOrgs = useMemo(() => {
    if (!scopeRole) return orgs;
    if (scopeRole.startsWith("hq_")) return orgs.filter((o) => o.code === HQ_CODE);
    if (scopeRole.startsWith("franchisee_")) return orgs.filter((o) => o.type === "franchisee");
    return orgs;
  }, [scopeRole, orgs]);

  // lockedOrg 模式：按 org.type 过滤合法 scopeRole（HQ → hq_*；franchisee → franchisee_*）
  const filteredScopeRoles = useMemo(() => {
    if (!lockedOrg) return SCOPE_ROLES;
    if (lockedOrg.code === HQ_CODE) return SCOPE_ROLES.filter((s) => s.value.startsWith("hq_"));
    if (lockedOrg.type === "franchisee") return SCOPE_ROLES.filter((s) => s.value.startsWith("franchisee_"));
    return [];
  }, [lockedOrg]);

  // scopeRole 变化时如果当前 organizationId 不在 filteredOrgs 内，清空
  // lockedOrg 模式下不拉 orgs（filteredOrgs 恒为空数组），必须跳过避免误清空 lockedOrg.id
  useEffect(() => {
    if (lockedOrg) return;
    if (!organizationId) return;
    if (!filteredOrgs.find((o) => o.id === organizationId)) setOrganizationId("");
  }, [lockedOrg, scopeRole, filteredOrgs, organizationId]);

  // 用户选择器需要 org.type 决定是否显示校区筛选：lockedOrg 直取，否则从已选主体推导
  const selectorOrgType: "direct" | "franchisee" =
    lockedOrg?.type ?? orgs.find((o) => o.id === organizationId)?.type ?? "franchisee";

  async function handleSubmit() {
    // 编辑模式：只改 scopeRole，走 PUT
    if (editingMember) {
      if (!scopeRole) { toast.error("请选择成员角色"); return; }
      const result = await mutate("/api/user-organizations", "PUT", { id: editingMember.id, scopeRole });
      if (result) {
        toast.success("成员角色已更新");
        onOpenChange(false); onSuccess();
      }
      return;
    }
    if (!userId) { toast.error("请选择用户"); return; }
    if (!scopeRole) { toast.error("请选择成员角色"); return; }
    if (!organizationId) { toast.error("请选择主体"); return; }
    const result = await mutate("/api/user-organizations", "POST", {
      userId, organizationId, scopeRole,
    });
    if (result) {
      toast.success("授权创建成功");
      onOpenChange(false); onSuccess();
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{editingMember ? "编辑成员角色" : "新增授权"}</DialogTitle></DialogHeader>
        <div className="space-y-4">
          <div>
            <Label>用户 <span className="text-red-500">*</span></Label>
            {editingMember ? (
              <p className="text-sm py-2 font-medium">
                {editingMember.user?.nickname ?? "—"}
                <span className="ml-2 text-xs text-muted-foreground font-mono">{editingMember.user?.username ?? ""}</span>
              </p>
            ) : organizationId ? (
              <MemberUserSelect
                organizationId={organizationId}
                orgType={selectorOrgType}
                value={userId}
                onChange={setUserId}
              />
            ) : (
              <p className="text-sm text-muted-foreground py-2">请先选择主体</p>
            )}
          </div>
          <div>
            <Label>成员角色 <span className="text-red-500">*</span></Label>
            <Select value={scopeRole} onValueChange={setScopeRole}>
              <SelectTrigger><SelectValue placeholder="选择成员角色" /></SelectTrigger>
              <SelectContent>
                {filteredScopeRoles.map((s) => (
                  <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {!lockedOrg && !editingMember && (
            <div>
              <Label>主体 <span className="text-red-500">*</span></Label>
              <Select value={organizationId} onValueChange={setOrganizationId} disabled={!scopeRole}>
                <SelectTrigger><SelectValue placeholder={scopeRole ? "选择主体" : "请先选成员角色"} /></SelectTrigger>
                <SelectContent>
                  {filteredOrgs.map((o) => (
                    <SelectItem key={o.id} value={o.id}>
                      {o.name} <span className="text-xs text-muted-foreground font-mono">（{o.code}）</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {scopeRole && filteredOrgs.length === 0 && (
                <p className="text-xs text-muted-foreground mt-1">
                  没有匹配的主体（{scopeRole.startsWith("hq_") ? "总部 HQ" : "加盟商"}）
                </p>
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleSubmit}>{editingMember ? "保存" : "创建"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
