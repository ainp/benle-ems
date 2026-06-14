"use client";

import { useEffect, useState, useCallback } from "react";
import { Building2 } from "lucide-react";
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
import { useMutation } from "@/hooks/use-fetch";
import { useCampusStore } from "@/hooks/use-campus";
import { toast } from "sonner";
import type { CampusRow } from "./settings-types";
import { CampusFormDialog } from "./campus-form-dialog";
import { CampusMerchantAccountsDialog } from "./campus-merchant-accounts-dialog";

export function CampusesTab() {
  const [campuses, setCampuses] = useState<CampusRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingCampus, setEditingCampus] = useState<CampusRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CampusRow | null>(null);
  const [merchantTarget, setMerchantTarget] = useState<CampusRow | null>(null);
  const [availableCities, setAvailableCities] = useState<string[]>([]);
  const { mutate } = useMutation();
  const setCampusList = useCampusStore((s) => s.setCampusList);

  // 刷新侧边栏校区选择器列表
  const refreshSwitcher = useCallback(() => {
    fetch("/api/campuses?simple=true").then((r) => r.json()).then((j) => {
      if (j.success) setCampusList(j.data);
    }).catch(() => {});
  }, [setCampusList]);

  useEffect(() => {
    fetch("/api/school-dicts?cities=true").then((r) => r.json()).then((j) => {
      if (j.success) setAvailableCities(j.data);
    }).catch(() => {});
  }, []);

  const loadCampuses = useCallback(() => {
    setLoading(true);
    fetch("/api/campuses")
      .then((r) => r.json())
      .then((json) => { if (json.success) setCampuses(json.data); })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { loadCampuses(); }, [loadCampuses]);

  function openCreate() { setEditingCampus(null); setDialogOpen(true); }
  function openEdit(c: CampusRow) { setEditingCampus(c); setDialogOpen(true); }

  async function handleDelete() {
    if (!deleteTarget) return;
    const result = await mutate(`/api/campuses?id=${deleteTarget.id}`, "DELETE");
    if (!result) return;
    toast.success("校区已删除"); setDeleteTarget(null); loadCampuses(); refreshSwitcher();
  }

  return (
    <div className="h-full flex flex-col gap-4">
      <div className="shrink-0 flex justify-end">
        <Button size="sm" onClick={openCreate}>新增校区</Button>
      </div>
      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : (
        <div className="rounded-lg border flex-1 min-h-0 overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>校区名称</TableHead>
                <TableHead>地址</TableHead>
                <TableHead>城市</TableHead>
                <TableHead>联系人</TableHead>
                <TableHead>定价档位</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>排序</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {campuses.length === 0 ? (
                <TableRow><TableCell colSpan={8} className="p-0"><EmptyState size="sm" icon={Building2} title="暂无校区" /></TableCell></TableRow>
              ) : campuses.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="font-medium">{c.name}</TableCell>
                  <TableCell className="max-w-48 truncate">{c.address ?? "-"}</TableCell>
                  <TableCell>{c.city ?? "-"}</TableCell>
                  <TableCell>{c.contactName ?? "-"}</TableCell>
                  <TableCell>
                    <Badge variant={c.priceTier === 2 ? "secondary" : "outline"}>
                      {c.priceTier === 2 ? "优惠档" : "标准档"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <Button variant={c.status === 1 ? "outline" : "default"} size="sm" className="text-xs h-6 px-2"
                      onClick={async () => {
                        const newStatus = c.status === 1 ? 0 : 1;
                        try {
                          const res = await fetch("/api/campuses", {
                            method: "PUT",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ id: c.id, status: newStatus }),
                          });
                          const json = await res.json();
                          if (json.success) {
                            toast.success(newStatus === 1 ? "已启用" : "已停用");
                            // 局部更新状态，避免整表 loading 闪烁
                            setCampuses((prev) => prev.map((item) =>
                              item.id === c.id ? { ...item, status: newStatus } : item
                            ));
                            refreshSwitcher();
                          } else {
                            toast.error(json.error?.message || "操作失败");
                          }
                        } catch {
                          toast.error("网络请求失败");
                        }
                      }}>
                      {c.status === 1 ? "停用" : "启用"}
                    </Button>
                  </TableCell>
                  <TableCell>{c.sort}</TableCell>
                  <TableCell>
                    <div className="flex gap-1">
                      <Button variant="ghost" size="sm" onClick={() => openEdit(c)}>编辑</Button>
                      <Button variant="ghost" size="sm" onClick={() => setMerchantTarget(c)}>收款账户</Button>
                      <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setDeleteTarget(c)}>删除</Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <CampusFormDialog open={dialogOpen} onOpenChange={setDialogOpen}
        editingCampus={editingCampus} availableCities={availableCities} onSuccess={() => { loadCampuses(); refreshSwitcher(); }} />

      <CampusMerchantAccountsDialog
        open={!!merchantTarget}
        onOpenChange={(open) => { if (!open) setMerchantTarget(null); }}
        campus={merchantTarget ? { id: merchantTarget.id, name: merchantTarget.name } : null} />

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除校区</AlertDialogTitle>
            <AlertDialogDescription>确定要删除校区「{deleteTarget?.name}」吗？删除后该校区下的数据将不可访问。</AlertDialogDescription>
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
