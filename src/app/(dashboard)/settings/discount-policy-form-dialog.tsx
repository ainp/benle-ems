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
import type { DiscountPolicyRow, DiscountPolicyTierRow } from "./settings-types";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: DiscountPolicyRow | null;
  defaultBusinessType?: "new" | "renew";
  onSuccess: () => void;
}

interface SimpleUser { id: string; nickname: string }

type TierDraft = { priceTier: 1 | 2; minHours: string; maxHours: string; value: string };

const EMPTY_TIER = (priceTier: 1 | 2): TierDraft => ({ priceTier, minHours: "", maxHours: "", value: "" });

export function DiscountPolicyFormDialog({ open, onOpenChange, editing, defaultBusinessType = "new", onSuccess }: Props) {
  const businessType = (editing?.businessType ?? defaultBusinessType) as "new" | "renew";
  const [name, setName] = useState("");
  // type=3 仅在 renew Tab 可选；type=1/2 仅在 new Tab 可选
  const [type, setType] = useState(businessType === "renew" ? "3" : "1");
  const [value, setValue] = useState("");
  const [valueB, setValueB] = useState("");
  const [scope, setScope] = useState("1");
  const [applyTo, setApplyTo] = useState<"tuition" | "textbook" | "all">("tuition");
  const [needApproval, setNeedApproval] = useState(true);
  const [approverType, setApproverType] = useState("1");
  const [approverUserId, setApproverUserId] = useState("");
  const [description, setDescription] = useState("");
  const [sort, setSort] = useState("0");
  const [tiers, setTiers] = useState<TierDraft[]>([EMPTY_TIER(1)]);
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
      const editTiers = (editing.tiers ?? []).map((t: DiscountPolicyTierRow) => ({
        priceTier: t.priceTier as 1 | 2,
        minHours: String(t.minHours),
        maxHours: t.maxHours == null ? "" : String(t.maxHours),
        value: String(t.value / 100),
      }));
      setTiers(editTiers.length > 0 ? editTiers : [EMPTY_TIER(1)]);
    } else {
      setName("");
      setType(defaultBusinessType === "renew" ? "3" : "1");
      setValue(""); setValueB("");
      setScope("1"); setApplyTo("tuition");
      setNeedApproval(true); setApproverType("1"); setApproverUserId("");
      setDescription(""); setSort("0");
      setTiers([EMPTY_TIER(1)]);
    }
  }, [open, editing, defaultBusinessType]);

  function updateTier(idx: number, patch: Partial<TierDraft>) {
    setTiers((arr) => arr.map((t, i) => (i === idx ? { ...t, ...patch } : t)));
  }
  function addTier(priceTier: 1 | 2) { setTiers((arr) => [...arr, EMPTY_TIER(priceTier)]); }
  function removeTier(idx: number) { setTiers((arr) => arr.filter((_, i) => i !== idx)); }

  async function handleSubmit() {
    if (!name.trim()) { toast.error("请输入政策名称"); return; }
    if (type !== "3") {
      if (!value) { toast.error("请输入标准档金额"); return; }
    } else {
      if (tiers.length === 0) { toast.error("续费阶梯至少 1 行"); return; }
      for (const t of tiers) {
        if (!t.minHours || !t.value) { toast.error("阶梯的下限与减免金额必填"); return; }
      }
    }
    if (needApproval && approverType === "2" && !approverUserId) {
      toast.error("请选择指定审批人"); return;
    }

    const body: Record<string, unknown> = {
      name: name.trim(),
      type: Number(type),
      value: type === "3" ? 0 : Math.round(Number(value) * 100),
      valueB: type === "3" ? null : (valueB ? Math.round(Number(valueB) * 100) : null),
      scope: Number(scope),
      applyTo,
      businessType,
      needApproval,
      approverType: needApproval ? Number(approverType) : 1,
      approverUserId: needApproval && approverType === "2" ? approverUserId : undefined,
      description: description.trim() || undefined,
      sort: Number(sort) || 0,
      tiers: type === "3" ? tiers.map((t) => ({
        priceTier: t.priceTier,
        minHours: Number(t.minHours),
        maxHours: t.maxHours ? Number(t.maxHours) : null,
        value: Math.round(Number(t.value) * 100),
      })) : [],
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
                  {isRenew && <SelectItem value="3">续费阶梯（按本单课时分档）</SelectItem>}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">适用范围</label>
              <Select value={scope} onValueChange={setScope} disabled={type === "3"}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">仅年报（按 SKU isAnnualPlan 判定）</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          {/* type=1/2：金额字段 + 优惠档 */}
          {type !== "3" && (
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="text-sm font-medium">{type === "1" ? "标准档减免（元）*" : "标准档单季价（元）*"}</label>
                <Input type="number" value={value} onChange={(e) => setValue(e.target.value)} placeholder="0.00" />
              </div>
              <div className="space-y-2">
                <label className="text-sm font-medium">{type === "1" ? "优惠档减免（元，留空=优惠档不可用）" : "优惠档单季价（元，留空=优惠档不可用）"}</label>
                <Input type="number" value={valueB} onChange={(e) => setValueB(e.target.value)} placeholder="留空=该政策在优惠档校区隐藏" />
              </div>
            </div>
          )}

          {/* type=3：阶梯动态行 */}
          {type === "3" && (
            <div className="space-y-2 border rounded-md p-3">
              <div className="flex items-center justify-between">
                <label className="text-sm font-medium">续费阶梯（命中：本单课时数落在 [min,max] + priceTier 匹配；多档命中取 minHours 最大者）</label>
                <div className="flex gap-1">
                  <Button size="sm" variant="outline" onClick={() => addTier(1)}>+ 标准档</Button>
                  <Button size="sm" variant="outline" onClick={() => addTier(2)}>+ 优惠档</Button>
                </div>
              </div>
              <table className="w-full text-xs">
                <thead><tr className="text-muted-foreground">
                  <th className="text-left pb-1">档位</th><th>下限 ≥</th><th>上限 ≤</th><th>减免（元）</th><th></th>
                </tr></thead>
                <tbody>
                  {tiers.map((t, i) => (
                    <tr key={i}>
                      <td>
                        <Select value={String(t.priceTier)} onValueChange={(v) => updateTier(i, { priceTier: Number(v) as 1 | 2 })}>
                          <SelectTrigger className="h-8 w-24"><SelectValue /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="1">标准档</SelectItem>
                            <SelectItem value="2">优惠档</SelectItem>
                          </SelectContent>
                        </Select>
                      </td>
                      <td><Input type="number" className="h-8" value={t.minHours} onChange={(e) => updateTier(i, { minHours: e.target.value })} /></td>
                      <td><Input type="number" className="h-8" value={t.maxHours} onChange={(e) => updateTier(i, { maxHours: e.target.value })} placeholder="留空=∞" /></td>
                      <td><Input type="number" className="h-8" value={t.value} onChange={(e) => updateTier(i, { value: e.target.value })} /></td>
                      <td><Button size="sm" variant="ghost" className="text-destructive" onClick={() => removeTier(i)}>删</Button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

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
