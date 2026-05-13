"use client";

import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { formatMoney } from "@/lib/money";
import type { DiscountPolicyRow } from "./settings-types";
import { discountPolicyTypeLabels, discountPolicyApplyToLabels, approverTypeLabels } from "./settings-types";
import { DiscountPolicyFormDialog } from "./discount-policy-form-dialog";

export function DiscountPoliciesTab() {
  const [policies, setPolicies] = useState<DiscountPolicyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<DiscountPolicyRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DiscountPolicyRow | null>(null);

  const loadPolicies = useCallback(() => {
    setLoading(true);
    fetch("/api/discount-policies")
      .then((r) => r.json())
      .then((j) => { if (j.success) setPolicies(j.data); })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { loadPolicies(); }, [loadPolicies]);

  function openCreate() { setEditing(null); setDialogOpen(true); }
  function openEdit(p: DiscountPolicyRow) { setEditing(p); setDialogOpen(true); }

  async function handleDelete() {
    if (!deleteTarget) return;
    const res = await fetch(`/api/discount-policies?id=${deleteTarget.id}`, { method: "DELETE" });
    const json = await res.json();
    if (json.success) {
      const { toast } = await import("sonner");
      toast.success("优惠政策已删除"); setDeleteTarget(null); loadPolicies();
    } else {
      const { toast } = await import("sonner");
      toast.error(json.error?.message || "删除失败");
    }
  }

  async function handleToggleStatus(p: DiscountPolicyRow) {
    const newStatus = p.status === 1 ? 0 : 1;
    const res = await fetch("/api/discount-policies", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: p.id, status: newStatus }),
    });
    const json = await res.json();
    if (json.success) {
      const { toast } = await import("sonner");
      toast.success(newStatus === 1 ? "已启用" : "已停用"); loadPolicies();
    }
  }

  return (
    <div className="h-full flex flex-col gap-4">
      <div className="shrink-0 flex justify-end">
        <Button size="sm" onClick={openCreate}>新增政策</Button>
      </div>
      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : (
        <div className="rounded-md border flex-1 min-h-0 overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-background">
              <TableRow>
                <TableHead className="w-12">排序</TableHead>
                <TableHead>名称</TableHead>
                <TableHead>类型</TableHead>
                <TableHead>作用对象</TableHead>
                <TableHead>金额</TableHead>
                <TableHead>需审批</TableHead>
                <TableHead>审批人</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {policies.length === 0 ? (
                <TableRow><TableCell colSpan={9} className="text-center py-8 text-muted-foreground">暂无优惠政策</TableCell></TableRow>
              ) : policies.map((p) => (
                <TableRow key={p.id}>
                  <TableCell>{p.sort}</TableCell>
                  <TableCell className="font-medium">{p.name}</TableCell>
                  <TableCell><Badge variant="outline">{discountPolicyTypeLabels[p.type]}</Badge></TableCell>
                  <TableCell>
                    <Badge variant="secondary">{discountPolicyApplyToLabels[p.applyTo ?? "tuition"]}</Badge>
                  </TableCell>
                  <TableCell>
                    {p.type === 1
                      ? formatMoney(p.value)
                      : `${formatMoney(p.value)}/季`}
                  </TableCell>
                  <TableCell>
                    <Badge variant={p.needApproval ? "default" : "secondary"}>
                      {p.needApproval ? "需审批" : "免审批"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {p.needApproval ? (
                      <>
                        <span className="text-sm">{approverTypeLabels[p.approverType]}</span>
                        {p.approverUser && (
                          <span className="text-xs text-muted-foreground ml-1">({p.approverUser.nickname})</span>
                        )}
                      </>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge
                      variant={p.status === 1 ? "default" : "secondary"}
                      className="cursor-pointer"
                      onClick={() => handleToggleStatus(p)}
                    >
                      {p.status === 1 ? "启用" : "停用"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex gap-1">
                      <Button variant="ghost" size="sm" onClick={() => openEdit(p)}>编辑</Button>
                      <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setDeleteTarget(p)}>删除</Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <DiscountPolicyFormDialog open={dialogOpen} onOpenChange={setDialogOpen} editing={editing} onSuccess={loadPolicies} />

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除优惠政策</AlertDialogTitle>
            <AlertDialogDescription>确定要删除「{deleteTarget?.name}」吗？已被订单使用的政策无法删除，请改为停用。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">删除</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
