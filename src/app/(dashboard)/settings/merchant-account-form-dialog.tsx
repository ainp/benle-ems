"use client";

/**
 * 收款账户新增/编辑表单弹窗（多商户 P1）
 * 校区 + 渠道在编辑时锁定（不可变，影响归属/回调）；私钥不在此录入。
 */

import { useState, useEffect } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { AccountRow } from "./merchant-account-types";

const CHANNELS = [
  { value: "wechat", label: "微信支付" },
  { value: "alipay", label: "支付宝" },
];

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing: AccountRow | null;
  onSuccess: () => void;
  /** 从校区弹窗打开时预置并锁定校区/渠道（新增模式） */
  presetCampusId?: string;
  presetChannel?: string;
}

export function MerchantAccountFormDialog({ open, onOpenChange, editing, onSuccess, presetCampusId, presetChannel }: Props) {
  const [campusId, setCampusId] = useState("");
  const [channel, setChannel] = useState("wechat");
  const [name, setName] = useState("");
  const [credentialRef, setCredentialRef] = useState("");
  const [status, setStatus] = useState("1");
  const [dailyLimit, setDailyLimit] = useState(""); // 元
  const [monthlyLimit, setMonthlyLimit] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [campuses, setCampuses] = useState<Array<{ id: string; name: string }>>([]);

  useEffect(() => {
    if (open) {
      fetch("/api/campuses?simple=true").then((r) => r.json()).then((j) => { if (j.success) setCampuses(j.data || []); });
    }
  }, [open]);

  useEffect(() => {
    if (editing) {
      setCampusId(editing.campusId);
      setChannel(editing.channel);
      setName(editing.name);
      setCredentialRef(editing.credentialRef ?? "");
      setStatus(String(editing.status));
      setDailyLimit(editing.dailyLimitCents != null ? String(editing.dailyLimitCents / 100) : "");
      setMonthlyLimit(editing.monthlyLimitCents != null ? String(editing.monthlyLimitCents / 100) : "");
    } else {
      setCampusId(presetCampusId ?? ""); setChannel(presetChannel ?? "wechat"); setName(""); setCredentialRef(""); setStatus("1"); setDailyLimit(""); setMonthlyLimit("");
    }
  }, [editing, open, presetCampusId, presetChannel]);

  async function handleSubmit() {
    if (!editing && !campusId) { toast.error("请选择校区"); return; }
    if (!name.trim()) { toast.error("请输入名称"); return; }

    const limitToCents = (v: string) => (v.trim() ? Math.round(parseFloat(v) * 100) : undefined);
    setSubmitting(true);
    try {
      const url = editing ? `/api/merchant-accounts?id=${editing.id}` : "/api/merchant-accounts";
      const method = editing ? "PATCH" : "POST";
      const common = {
        name: name.trim(),
        credentialRef: credentialRef.trim(),
        status: Number(status),
        dailyLimitCents: limitToCents(dailyLimit),
        monthlyLimitCents: limitToCents(monthlyLimit),
      };
      const body = editing ? common : { campusId, channel, ...common };
      const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const json = await res.json();
      if (json.success) {
        toast.success(editing ? "已更新" : "已创建");
        onOpenChange(false);
        onSuccess();
      } else {
        toast.error(json.error?.message ?? (editing ? "更新失败" : "创建失败"));
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "网络错误");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{editing ? "编辑收款账户" : "新增收款账户"}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1">
            <Label>校区</Label>
            <Select value={campusId} onValueChange={setCampusId} disabled={!!editing || !!presetCampusId}>
              <SelectTrigger><SelectValue placeholder="选择校区" /></SelectTrigger>
              <SelectContent>
                {campuses.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label>支付渠道</Label>
            <Select value={channel} onValueChange={setChannel} disabled={!!editing || !!presetChannel}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {CHANNELS.map((c) => <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1">
            <Label>名称</Label>
            <Input placeholder="如：本乐珠海-微信商户" value={name} onChange={(e) => setName(e.target.value)} />
          </div>

          <div className="space-y-1">
            <Label>凭证引用（credentialRef）</Label>
            <Input placeholder="校区拼音，如 ZHUHAI" value={credentialRef} onChange={(e) => setCredentialRef(e.target.value)} />
            <p className="text-xs text-muted-foreground">
              对应 sops 凭证前缀 <code>MERCHANT_&#123;ref&#125;_{channel.toUpperCase()}_*</code>。私钥由总部在 sops 配置，不在此录入。留空则回退全局商户。
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div className="space-y-1">
              <Label>日限额（元，选填）</Label>
              <Input type="number" placeholder="不限" value={dailyLimit} onChange={(e) => setDailyLimit(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>月限额（元，选填）</Label>
              <Input type="number" placeholder="不限" value={monthlyLimit} onChange={(e) => setMonthlyLimit(e.target.value)} />
            </div>
          </div>

          <div className="space-y-1">
            <Label>状态</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="1">启用</SelectItem>
                <SelectItem value="0">停用</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <DialogFooter>
          <Button onClick={handleSubmit} disabled={submitting}>
            {submitting && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {editing ? "保存" : "创建"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
