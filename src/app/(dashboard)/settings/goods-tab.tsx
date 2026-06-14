"use client";

import { useEffect, useState, useCallback } from "react";
import { Package } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { formatMoney } from "@/lib/money";
import type { GoodsRow } from "./settings-types";
import { goodsCategoryTypeLabels } from "./settings-types";
import { GoodsFormDialog } from "./goods-form-dialog";

export function GoodsTab() {
  const [goods, setGoods] = useState<GoodsRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<GoodsRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<GoodsRow | null>(null);

  const loadGoods = useCallback(() => {
    setLoading(true);
    fetch("/api/goods").then((r) => r.json()).then((j) => {
      if (j.success) setGoods(j.data);
    }).finally(() => setLoading(false));
  }, []);

  useEffect(() => { loadGoods(); }, [loadGoods]);

  function openCreate() { setEditing(null); setDialogOpen(true); }
  function openEdit(g: GoodsRow) { setEditing(g); setDialogOpen(true); }

  async function handleDelete() {
    if (!deleteTarget) return;
    const res = await fetch(`/api/goods?id=${deleteTarget.id}`, { method: "DELETE" });
    const json = await res.json();
    if (json.success) {
      const { toast } = await import("sonner");
      toast.success("商品已删除"); setDeleteTarget(null); loadGoods();
    } else {
      const { toast } = await import("sonner");
      toast.error(json.error?.message || "删除失败");
    }
  }

  return (
    <div className="h-full flex flex-col gap-4">
      <div className="shrink-0 flex justify-end">
        <Button size="sm" onClick={openCreate}>新增商品</Button>
      </div>
      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : (
        <div className="rounded-lg border flex-1 min-h-0 overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>商品名称</TableHead>
                <TableHead>类型</TableHead>
                <TableHead>标准价</TableHead>
                <TableHead>优惠价</TableHead>
                <TableHead>排序</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {goods.length === 0 ? (
                <TableRow><TableCell colSpan={7} className="p-0"><EmptyState size="sm" icon={Package} title="暂无商品" /></TableCell></TableRow>
              ) : goods.map((g) => (
                <TableRow key={g.id}>
                  <TableCell className="font-medium">{g.name}</TableCell>
                  <TableCell><Badge variant="outline">{goodsCategoryTypeLabels[g.categoryType] || g.categoryType}</Badge></TableCell>
                  <TableCell>{formatMoney(g.price)}</TableCell>
                  <TableCell>{g.priceB != null ? formatMoney(g.priceB) : "-"}</TableCell>
                  <TableCell>{g.sort}</TableCell>
                  <TableCell><Badge variant={g.status === 1 ? "default" : "secondary"}>{g.status === 1 ? "上架" : "下架"}</Badge></TableCell>
                  <TableCell>
                    <div className="flex gap-1">
                      <Button variant="ghost" size="sm" onClick={() => openEdit(g)}>编辑</Button>
                      <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setDeleteTarget(g)}>删除</Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <GoodsFormDialog open={dialogOpen} onOpenChange={setDialogOpen} editing={editing} onSuccess={loadGoods} />

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除商品</AlertDialogTitle>
            <AlertDialogDescription>确定要删除商品「{deleteTarget?.name}」吗？已被订单使用的商品无法删除。</AlertDialogDescription>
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
