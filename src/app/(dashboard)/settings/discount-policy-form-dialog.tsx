"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import type { DiscountPolicyRow } from "./settings-types";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: DiscountPolicyRow | null;
  onSuccess: () => void;
}

interface SimpleUser { id: string; nickname: string }

export function DiscountPolicyFormDialog({ open, onOpenChange, editing, onSuccess }: Props) {
  const [name, setName] = useState("");
  const [type, setType] = useState("1");
  const [value, setValue] = useState("");
  const [scope, setScope] = useState("1");
  const [applyTo, setApplyTo] = useState<"tuition" | "textbook" | "all">("tuition");
  const [needApproval, setNeedApproval] = useState(true);
  const [approverType, setApproverType] = useState("1");
  const [approverUserId, setApproverUserId] = useState("");
  const [description, setDescription] = useState("");
  const [sort, setSort] = useState("0");
  const [users, setUsers] = useState<SimpleUser[]>([]);
  const { mutate } = useMutation();

  // 加载用户列表（用于指定审批人选择）
  useEffect(() => {
    if (open && needApproval && approverType === "2") {
      fetch("/api/users?simple=true&pageSize=200")
        .then((r) => r.json())
        .then((j) => { if (j.success) setUsers(j.data); });
    }
  }, [open, needApproval, approverType]);

  useEffect(() => {
    if (open && editing) {
      setName(editing.name);
      setType(String(editing.type));
      setValue(String(editing.value / 100));
      setScope(String(editing.scope));
      setApplyTo(editing.applyTo ?? "tuition");
      setNeedApproval(editing.needApproval);
      setApproverType(String(editing.approverType));
      setApproverUserId(editing.approverUserId || "");
      setDescription(editing.description || "");
      setSort(String(editing.sort));
    } else if (open) {
      setName(""); setType("1"); setValue("");
      setScope("1"); setApplyTo("tuition");
      setNeedApproval(true); setApproverType("1");
      setApproverUserId(""); setDescription(""); setSort("0");
    }
  }, [open, editing]);

  async function handleSubmit() {
    if (!name.trim()) { toast.error("请输入政策名称"); return; }
    if (!value) { toast.error("请输入金额"); return; }
    if (needApproval && approverType === "2" && !approverUserId) {
      toast.error("请选择指定审批人"); return;
    }

    const body: Record<string, unknown> = {
      name: name.trim(),
      type: Number(type),
      value: Math.round(Number(value) * 100),
      scope: Number(scope),
      applyTo,
      needApproval,
      approverType: needApproval ? Number(approverType) : 1,
      approverUserId: needApproval && approverType === "2" ? approverUserId : undefined,
      description: description.trim() || undefined,
      sort: Number(sort) || 0,
    };

    if (editing) {
      body.id = editing.id;
      const result = await mutate("/api/discount-policies", "PUT", body);
      if (result) { toast.success("政策更新成功"); onOpenChange(false); onSuccess(); }
    } else {
      const result = await mutate("/api/discount-policies", "POST", body);
      if (result) { toast.success("政策创建成功"); onOpenChange(false); onSuccess(); }
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{editing ? "编辑优惠政策" : "新增优惠政策"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 max-h-[60vh] overflow-y-auto pr-1">
          <div className="space-y-2">
            <label className="text-sm font-medium">政策名称 *</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="如：总经理优惠" />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">优惠类型</label>
              <Select value={type} onValueChange={setType}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">固定减免</SelectItem>
                  <SelectItem value="2">特殊定价</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">
                {type === "1" ? "减免金额（元）*" : "单季价格（元）*"}
              </label>
              <Input type="number" value={value} onChange={(e) => setValue(e.target.value)} placeholder="0.00" />
              {type === "2" && value && (
                <p className="text-xs text-muted-foreground">年报价格 = {Number(value) * 4} 元</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">适用范围</label>
              <Select value={scope} onValueChange={setScope}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">仅年报</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">需审批</label>
              <Select value={needApproval ? "true" : "false"} onValueChange={(v) => setNeedApproval(v === "true")}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="true">需要审批</SelectItem>
                  <SelectItem value="false">免审批（直接减免）</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium">作用对象</label>
            <Select value={applyTo} onValueChange={(v) => setApplyTo(v as "tuition" | "textbook" | "all")}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="tuition">仅学费（减免只摊到学费）</SelectItem>
                <SelectItem value="textbook">仅教材（整额清零教材费，如二胎年报）</SelectItem>
                <SelectItem value="all">学费 + 教材（先摊学费、溢出摊教材）</SelectItem>
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              自定义金额类政策（如特殊类别/总经理优惠）建议选「学费 + 教材」，避免减免金额被学费上限封顶
            </p>
          </div>

          {needApproval && (
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="text-sm font-medium">审批人类型</label>
                <Select value={approverType} onValueChange={setApproverType}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="1">校区校长</SelectItem>
                    <SelectItem value="2">指定审批人</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {approverType === "2" && (
                <div className="space-y-2">
                  <label className="text-sm font-medium">指定审批人 *</label>
                  <Select value={approverUserId} onValueChange={setApproverUserId}>
                    <SelectTrigger><SelectValue placeholder="请选择" /></SelectTrigger>
                    <SelectContent>
                      {users.map((u) => (
                        <SelectItem key={u.id} value={u.id}>{u.nickname}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>
          )}

          <div className="space-y-2">
            <label className="text-sm font-medium">政策说明</label>
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="政策定义/使用说明（可选）" rows={2} />
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium">排序</label>
            <Input type="number" value={sort} onChange={(e) => setSort(e.target.value)} placeholder="0" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleSubmit}>{editing ? "保存" : "创建"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
