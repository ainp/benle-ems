"use client";

/**
 * 校区收款账户管理弹窗（多商户 P2-A）
 * 从「校区管理」每行入口打开：管理该校区微信/支付宝两个渠道的收款账户 + 集团级轮换开关。
 * 凭证私钥不在此录入，仅录 credentialRef（sops env 前缀）。
 */

import { useState, useEffect, useCallback } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Plus, Pencil, ToggleLeft, ToggleRight, Trash2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import { MerchantAccountFormDialog } from "./merchant-account-form-dialog";
import type { AccountRow } from "./merchant-account-types";

const CHANNELS = [
  { key: "wechat", label: "微信支付" },
  { key: "alipay", label: "支付宝" },
] as const;
type ChannelKey = (typeof CHANNELS)[number]["key"];

function fmtLimit(cents: number | null): string {
  return cents != null ? `¥${(cents / 100).toLocaleString()}` : "—";
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  campus: { id: string; name: string } | null;
}

export function CampusMerchantAccountsDialog({ open, onOpenChange, campus }: Props) {
  const { isSuperAdmin } = useAuth();
  const [accounts, setAccounts] = useState<AccountRow[]>([]);
  const [rotation, setRotation] = useState<{ wechat: boolean; alipay: boolean } | null>(null);
  const [rotationErr, setRotationErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [savingChannel, setSavingChannel] = useState<ChannelKey | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<AccountRow | null>(null);
  const [presetChannel, setPresetChannel] = useState<ChannelKey>("wechat");

  const load = useCallback(async () => {
    if (!campus) return;
    setLoading(true);
    setRotationErr(null);
    try {
      const [accRes, rotRes] = await Promise.all([
        fetch(`/api/merchant-accounts?campusId=${campus.id}`),
        fetch(`/api/admin/system-configs/rotation-enabled?campusId=${campus.id}`),
      ]);
      const accJson = await accRes.json();
      if (accJson.success) setAccounts(accJson.data || []);
      const rotJson = await rotRes.json();
      if (rotJson.success) {
        setRotation({ wechat: rotJson.data.wechat, alipay: rotJson.data.alipay });
      } else {
        setRotation(null);
        setRotationErr(rotJson.error?.message ?? "轮换开关读取失败");
      }
    } finally {
      setLoading(false);
    }
  }, [campus]);

  useEffect(() => {
    if (open && campus) load();
  }, [open, campus, load]);

  // 该渠道真实独立账户数（credentialRef 非空 + 启用）——用于「轮换是否实际生效」提示
  function realPoolSize(channel: ChannelKey): number {
    return accounts.filter((a) => a.channel === channel && a.status === 1 && !!a.credentialRef).length;
  }

  async function toggleRotation(channel: ChannelKey, next: boolean) {
    if (!campus || !rotation) return;
    const prev = rotation;
    setRotation({ ...rotation, [channel]: next }); // 乐观更新
    setSavingChannel(channel);
    try {
      const res = await fetch("/api/admin/system-configs/rotation-enabled", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ campusId: campus.id, channel, enabled: next }),
      });
      const json = await res.json();
      if (json.success) {
        toast.success(`${CHANNELS.find((c) => c.key === channel)?.label}轮换已${next ? "开启" : "关闭"}`);
      } else {
        setRotation(prev); // 回滚
        toast.error(json.error?.message ?? "更新失败");
      }
    } catch {
      setRotation(prev);
      toast.error("网络错误");
    } finally {
      setSavingChannel(null);
    }
  }

  async function toggleStatus(item: AccountRow) {
    const res = await fetch(`/api/merchant-accounts?id=${item.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: item.status === 1 ? 0 : 1 }),
    });
    const json = await res.json();
    if (json.success) {
      toast.success(item.status === 1 ? "已停用" : "已启用");
      load();
    } else {
      toast.error(json.error?.message ?? "操作失败");
    }
  }

  async function handleDelete(item: AccountRow) {
    if (!confirm(`确定删除收款账户「${item.name}」吗？`)) return;
    const res = await fetch(`/api/merchant-accounts?id=${item.id}`, { method: "DELETE" });
    const json = await res.json();
    if (json.success) {
      toast.success("已删除");
      load();
    } else {
      toast.error(json.error?.message ?? "删除失败");
    }
  }

  function openCreate(channel: ChannelKey) {
    setEditing(null);
    setPresetChannel(channel);
    setFormOpen(true);
  }
  function openEdit(item: AccountRow) {
    setEditing(item);
    setPresetChannel(item.channel);
    setFormOpen(true);
  }

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>收款账户 · {campus?.name}</DialogTitle>
            <DialogDescription>
              管理本校区微信 / 支付宝收款账户。下单时按校区选本校账户收款，记账归属不变。凭证私钥由总部在 sops 配置，此处仅录引用（credentialRef）。
            </DialogDescription>
          </DialogHeader>

          {loading ? (
            <p className="text-center text-muted-foreground py-10">加载中...</p>
          ) : (
            <div className="space-y-5">
              {CHANNELS.map((ch) => {
                // 渲染该渠道全部账户（同渠道多账户=轮换池场景，必须每条都可管理，不能只展示一条）
                const rows = accounts.filter((a) => a.channel === ch.key);
                const poolSize = realPoolSize(ch.key);
                const rotOn = rotation?.[ch.key] ?? true;
                return (
                  <div key={ch.key} className="rounded-md border p-3 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Badge variant="outline">{ch.label}</Badge>
                        {rows.length === 0 && <span className="text-xs text-muted-foreground">尚未配置</span>}
                      </div>
                      {/* 集团级轮换开关 */}
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-muted-foreground">轮换收款</span>
                        <Switch
                          checked={rotOn}
                          disabled={!isSuperAdmin || !rotation || savingChannel === ch.key}
                          onCheckedChange={(v) => toggleRotation(ch.key, v)}
                        />
                        {savingChannel === ch.key && <Loader2 className="h-3 w-3 animate-spin" />}
                      </div>
                    </div>

                    {/* 账户行（全量；旧系统设置 Tab 下线后此处是唯一管理入口） */}
                    {rows.map((item) => (
                      <div key={item.id} className="flex items-center justify-between text-sm">
                        <div className="space-y-0.5">
                          <div className="font-medium">{item.name}</div>
                          <div className="text-xs">
                            {item.credentialRef
                              ? <>凭证 <code className="text-xs">{item.credentialRef}</code></>
                              : <span className="text-destructive">未配置凭证（将回退全局商户）</span>}
                            <span className="text-muted-foreground ml-2">
                              限额 {fmtLimit(item.dailyLimitCents)} / {fmtLimit(item.monthlyLimitCents)}
                            </span>
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          <Badge variant={item.status === 1 ? "default" : "secondary"} className="text-xs">
                            {item.status === 1 ? "启用" : "停用"}
                          </Badge>
                          <Button variant="ghost" size="sm" className="h-7" onClick={() => openEdit(item)}>
                            <Pencil className="mr-1 h-3 w-3" />编辑
                          </Button>
                          <Button variant="ghost" size="sm" className="h-7" onClick={() => toggleStatus(item)}>
                            {item.status === 1
                              ? <><ToggleRight className="mr-1 h-3 w-3" />停用</>
                              : <><ToggleLeft className="mr-1 h-3 w-3" />启用</>}
                          </Button>
                          <Button variant="ghost" size="sm" className="h-7 text-destructive" onClick={() => handleDelete(item)}>
                            <Trash2 className="mr-1 h-3 w-3" />删除
                          </Button>
                        </div>
                      </div>
                    ))}
                    {/* 新增常驻：同渠道可加多账户（轮换池） */}
                    <Button variant={rows.length === 0 ? "outline" : "ghost"} size="sm" className={rows.length === 0 ? undefined : "h-7 text-muted-foreground"} onClick={() => openCreate(ch.key)}>
                      <Plus className="mr-1 h-3 w-3" />新增{ch.label}账户
                    </Button>

                    {/* 轮换生效提示 */}
                    <p className="text-xs text-muted-foreground">
                      {!rotOn
                        ? "轮换已关闭：本渠道强制按本校账户自收（即使集团内有 ≥2 个真实账户）。"
                        : poolSize >= 2
                          ? `轮换已开启：本集团该渠道有 ${poolSize} 个真实账户，按实收均衡+限额削峰自动轮换。`
                          : `轮换已开启，但本集团该渠道真实账户不足 2 个（当前 ${poolSize} 个），暂按本校自收，待 ≥2 个后自动生效。`}
                    </p>
                  </div>
                );
              })}

              {rotationErr && <p className="text-xs text-destructive">轮换开关：{rotationErr}</p>}
              {!isSuperAdmin && (
                <p className="text-xs text-muted-foreground">轮换开关按集团（法人）生效，仅超级管理员可调整。</p>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* 复用新增/编辑表单：校区+渠道预置并锁定 */}
      <MerchantAccountFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        editing={editing}
        presetCampusId={campus?.id}
        presetChannel={presetChannel}
        onSuccess={() => { setFormOpen(false); load(); }}
      />
    </>
  );
}
