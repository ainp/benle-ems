"use client";

/**
 * 收款账户管理 Tab（多商户 P1）
 * 按校区分组查看微信/支付宝收款账户，支持新增、编辑、启停、删除。
 * 凭证（私钥等）不在此录入，仅录 credentialRef（校区拼音，对应 sops env 前缀）。
 */

import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Plus, Trash2, ToggleLeft, ToggleRight, Pencil } from "lucide-react";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import { MerchantAccountFormDialog } from "./merchant-account-form-dialog";

const CHANNEL_LABELS: Record<string, string> = { wechat: "微信支付", alipay: "支付宝" };

export interface AccountRow {
  id: string;
  campusId: string;
  campus: { id: string; name: string };
  channel: "wechat" | "alipay";
  name: string;
  credentialRef: string | null;
  status: number;
  weight: number | null;
  dailyLimitCents: number | null;
  monthlyLimitCents: number | null;
  createdAt: string;
}

function fmtLimit(cents: number | null): string {
  return cents != null ? `¥${(cents / 100).toLocaleString()}` : "—";
}

export function MerchantAccountsTab() {
  const { mutate } = useMutation();
  const [list, setList] = useState<AccountRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<AccountRow | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    const res = await fetch("/api/merchant-accounts");
    const json = await res.json();
    if (json.success) setList(json.data || []);
    setLoading(false);
  }, []);

  useEffect(() => { loadData(); }, [loadData]);

  async function handleToggle(item: AccountRow) {
    const result = await mutate(`/api/merchant-accounts?id=${item.id}`, "PATCH", { status: item.status === 1 ? 0 : 1 });
    if (result) { toast.success(item.status === 1 ? "已停用" : "已启用"); loadData(); }
  }

  async function handleDelete(item: AccountRow) {
    if (!confirm(`确定删除收款账户「${item.name}」吗？`)) return;
    const result = await mutate(`/api/merchant-accounts?id=${item.id}`, "DELETE");
    if (result) { toast.success("已删除"); loadData(); }
  }

  const grouped = list.reduce<Record<string, { campusName: string; items: AccountRow[] }>>((acc, item) => {
    if (!acc[item.campusId]) acc[item.campusId] = { campusName: item.campus.name, items: [] };
    acc[item.campusId].items.push(item);
    return acc;
  }, {});

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          管理各校区的微信 / 支付宝收款账户。下单时按校区选本校账户收款，记账归属不变。凭证私钥由总部在 sops 配置，此处仅录引用（credentialRef）。
        </p>
        <Button size="sm" onClick={() => { setEditing(null); setDialogOpen(true); }}>
          <Plus className="mr-1 h-4 w-4" />新增收款账户
        </Button>
      </div>

      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : list.length === 0 ? (
        <p className="text-center text-muted-foreground py-16">暂无收款账户，请点击「新增收款账户」添加</p>
      ) : (
        <div className="space-y-6">
          {Object.entries(grouped).map(([campusId, group]) => (
            <div key={campusId}>
              <h3 className="text-sm font-medium mb-2">{group.campusName}</h3>
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-[96px]">渠道</TableHead>
                      <TableHead>名称</TableHead>
                      <TableHead>凭证引用</TableHead>
                      <TableHead className="w-[110px]">日 / 月限额</TableHead>
                      <TableHead className="w-[72px]">状态</TableHead>
                      <TableHead className="text-right">操作</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {group.items.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell>
                          <Badge variant="outline">{CHANNEL_LABELS[item.channel] ?? item.channel}</Badge>
                        </TableCell>
                        <TableCell className="font-medium">{item.name}</TableCell>
                        <TableCell>
                          {item.credentialRef
                            ? <code className="text-xs">{item.credentialRef}</code>
                            : <span className="text-xs text-destructive">未配置（将回退全局商户）</span>}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {fmtLimit(item.dailyLimitCents)} / {fmtLimit(item.monthlyLimitCents)}
                        </TableCell>
                        <TableCell>
                          <Badge variant={item.status === 1 ? "default" : "secondary"}>
                            {item.status === 1 ? "启用" : "停用"}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right space-x-1">
                          <Button variant="ghost" size="sm" className="h-7" onClick={() => { setEditing(item); setDialogOpen(true); }}>
                            <Pencil className="mr-1 h-3 w-3" />编辑
                          </Button>
                          <Button variant="ghost" size="sm" className="h-7" onClick={() => handleToggle(item)}>
                            {item.status === 1
                              ? <><ToggleRight className="mr-1 h-3 w-3" />停用</>
                              : <><ToggleLeft className="mr-1 h-3 w-3" />启用</>}
                          </Button>
                          <Button variant="ghost" size="sm" className="h-7 text-destructive" onClick={() => handleDelete(item)}>
                            <Trash2 className="mr-1 h-3 w-3" />删除
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          ))}
        </div>
      )}

      <MerchantAccountFormDialog open={dialogOpen} onOpenChange={setDialogOpen} editing={editing} onSuccess={loadData} />
    </div>
  );
}
