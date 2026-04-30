"use client";

import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { useMutation } from "@/hooks/use-fetch";
import { useRoleNamesStore } from "@/hooks/use-role-names";
import type { RoleRow } from "./settings-types";

interface Props {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  role: RoleRow | null;
  onSuccess: () => void;
}

export function RoleEditDialog({ open, onOpenChange, role, onSuccess }: Props) {
  const [name, setName] = useState("");
  const { mutate, lastErrorRef } = useMutation();
  const refreshRoleNames = useRoleNamesStore((s) => s.refresh);

  useEffect(() => {
    if (open && role) setName(role.name);
  }, [open, role]);

  async function handleSave() {
    if (!role) return;
    if (!name.trim()) { toast.error("角色名称不能为空"); return; }
    if (name.trim() === role.name) { onOpenChange(false); return; }
    const result = await mutate("/api/roles", "PUT", { id: role.id, name: name.trim() });
    if (result) {
      toast.success("角色名称已更新");
      // 刷新全局角色名缓存，所有动态显示位置立即生效
      await refreshRoleNames();
      onOpenChange(false);
      onSuccess();
    } else {
      toast.error(lastErrorRef.current ?? "更新失败");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <DialogHeader><DialogTitle>编辑角色名称</DialogTitle></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <label className="text-sm font-medium">角色名称 *</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={50} placeholder="如 销售顾问 / 学习管家" />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-muted-foreground">编码（不可修改）</label>
            <Input value={role?.code ?? ""} disabled className="font-mono text-xs" />
          </div>
          <p className="text-xs text-muted-foreground">
            修改名称后，全系统页面（用户管理 / 学生 / 线索 / 首页等）立即按新名称显示。编码用于权限判断，不可改。
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleSave}>保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
