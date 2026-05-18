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
  defaultBusinessType?: "new" | "renew";
  onSuccess: () => void;
}

interface SimpleUser { id: string; nickname: string }

export function DiscountPolicyFormDialog({ open, onOpenChange, editing, defaultBusinessType = "new", onSuccess }: Props) {
  const businessType = (editing?.businessType ?? defaultBusinessType) as "new" | "renew";
  // 招新 Tab: type=1 固定减免 / 2 特殊定价；续费 Tab: type=3 续费优惠（单值，与 type=1 等价）
  const [type, setType] = useState(businessType === "renew" ? "3" : "1");
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [valueB, setValueB] = useState("");
  // 招新 Tab 默认 scope=1（仅招新优惠 SKU）；续费 Tab 默认 scope=2（仅续费优惠 SKU）
  const [scope, setScope] = useState(businessType === "renew" ? "2" : "1");
  const [applyTo, setApplyTo] = useState<"tuition" | "textbook" | "all">("tuition");
  const [needApproval, setNeedApproval] = useState(true);
  const [approverType, setApproverType] = useState("1");
  const [approverUserId, setApproverUserId] = useState("");
  const [description, setDescription] = useState("");
  const [sort, setSort] = useState("0");
  const [users, setUsers] = useState<SimpleUser[]>([]);
  const { mutate } = useMutation();

  useEffect(() => {
    if (open && needApproval && approverType === "2") {
      fetch("/api/users?simple=true&pageSize=200")
        .then((r) => r.json())
        .then((j) => { if (j.success) setUsers(j.data); });
    }
  }, [open, needApproval, approverType]);

  useEffect(() => {
    if (!open) return;
    if (editing) {
      setName(editing.name);
      setType(String(editing.type));
      setValue(String(editing.value / 100));
      setValueB(editing.valueB == null ? "" : String(editing.valueB / 100));
      setScope(String(editing.scope));
      setApplyTo(editing.applyTo ?? "tuition");
      setNeedApproval(editing.needApproval);
      setApproverType(String(editing.approverType));
      setApproverUserId(editing.approverUserId || "");
      setDescription(editing.description || "");
      setSort(String(editing.sort));
    } else {
      setName("");
      setType(defaultBusinessType === "renew" ? "3" : "1");
      setValue(""); setValueB("");
      setScope(defaultBusinessType === "renew" ? "2" : "1");
      setApplyTo("tuition");
      setNeedApproval(true); setApproverType("1"); setApproverUserId("");
      setDescription(""); setSort("0");
    }
  }, [open, editing, defaultBusinessType]);

  async function handleSubmit() {
    if (!name.trim()) { toast.error("请输入政策名称"); return; }
    if (!value) { toast.error("请输入标准档金额"); return; }
    if (needApproval && approverType === "2" && !approverUserId) {
      toast.error("请选择指定审批人"); return;
    }

    const body: Record<string, unknown> = {
      name: name.trim(),
      type: Number(type),
      value: Math.round(Number(value) * 100),
      valueB: valueB ? Math.round(Number(valueB) * 100) : null,
      scope: Number(scope),
      applyTo,
      businessType,
      needApproval,
      approverType: needApproval ? Number(approverType) : 1,
      approverUserId: needApproval && approverType === "2" ? approverUserId : undefined,
      description: description.trim() || undefined,
      sort: Number(sort) || 0,
    };

    const path = "/api/discount-policies";
    if (editing) {
      body.id = editing.id;
      const result = await mutate(path, "PUT", body);
      if (result) { toast.success("政策更新成功"); onOpenChange(false); onSuccess(); }
    } else {
      const result = await mutate(path, "POST", body);
      if (result) { toast.success("政策创建成功"); onOpenChange(false); onSuccess(); }
    }
  }

  const isRenew = businessType === "renew";
  // type=2 特殊定价不受 scope 过滤；type=1/3 按 scope 过滤
  const scopeDisabled = type === "2";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{editing ? "编辑" : "新增"}{isRenew ? "续费" : "招新"}政策</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 max-h-[65vh] overflow-y-auto pr-1">
          <div className="space-y-2">
            <label className="text-sm font-medium">政策名称 *</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={isRenew ? "如：续费优惠" : "如：总经理优惠"} />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">优惠类型</label>
              <Select value={type} onValueChange={setType}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {!isRenew && <SelectItem value="1">固定减免</SelectItem>}
                  {!isRenew && <SelectItem value="2">特殊定价（按季）</SelectItem>}
                  {isRenew && <SelectItem value="3">续费优惠（固定减免）</SelectItem>}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">适用范围</label>
              <Select value={scope} onValueChange={setScope} disabled={scopeDisabled}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">仅招新优惠 SKU（按 SKU isAnnualPlan 判定）</SelectItem>
                  <SelectItem value="2">仅续费优惠 SKU（按 SKU 绑定的续费档位精确匹配）</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* 金额字段（type=1/3 = 标准档减免 / type=2 = 单季价） */}
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">{type === "2" ? "标准档单季价（元）*" : "标准档减免（元）*"}</label>
              <Input type="number" value={value} onChange={(e) => setValue(e.target.value)} placeholder="0.00" />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">{type === "2" ? "优惠档单季价（元，留空=优惠档不可用）" : "优惠档减免（元，留空=优惠档不可用）"}</label>
              <Input type="number" value={valueB} onChange={(e) => setValueB(e.target.value)} placeholder="留空=该政策在优惠档校区隐藏" />
            </div>
          </div>

          <div className="space-y-2">
            <label className="text-sm font-medium">作用对象</label>
            <Select value={applyTo} onValueChange={(v) => setApplyTo(v as "tuition" | "textbook" | "all")}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="tuition">仅学费</SelectItem>
                <SelectItem value="textbook">仅教材（整额清零）</SelectItem>
                <SelectItem value="all">学费 + 教材</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-2 gap-4">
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
            {needApproval && (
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
            )}
          </div>
          {needApproval && approverType === "2" && (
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

          <div className="space-y-2">
            <label className="text-sm font-medium">政策说明</label>
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="可选" rows={2} />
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
