"use client";
import { FolderTree } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";

import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import type { CategoryOption } from "./settings-types";

export function CoursesCategorySection() {
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [catDialogOpen, setCatDialogOpen] = useState(false);
  const [catEditing, setCatEditing] = useState<CategoryOption | null>(null);
  const [catFormName, setCatFormName] = useState("");
  const [catFormParentId, setCatFormParentId] = useState("");
  const [catFormSort, setCatFormSort] = useState("0");
  const [catDeleteTarget, setCatDeleteTarget] = useState<CategoryOption | null>(null);
  const { mutate } = useMutation();

  const loadCategories = useCallback(() => {
    fetch("/api/categories").then((r) => r.json()).then((j) => {
      if (j.success) setCategories(j.data);
    });
  }, []);

  useEffect(() => { loadCategories(); }, [loadCategories]);

  const flatCategoriesForTable: { cat: CategoryOption; parentName?: string; isChild: boolean }[] = [];
  for (const cat of categories) {
    flatCategoriesForTable.push({ cat, isChild: false });
    if (cat.children) {
      for (const child of cat.children) {
        flatCategoriesForTable.push({ cat: child, parentName: cat.name, isChild: true });
      }
    }
  }

  function resetCatForm() { setCatFormName(""); setCatFormParentId(""); setCatFormSort("0"); setCatEditing(null); }
  function openCatCreate() { resetCatForm(); setCatDialogOpen(true); }
  function openCatEdit(cat: CategoryOption, parentId?: string) {
    setCatEditing(cat); setCatFormName(cat.name);
    setCatFormParentId(parentId || ""); setCatFormSort(String(cat.sort ?? 0));
    setCatDialogOpen(true);
  }

  async function handleCatSubmit() {
    if (!catFormName.trim()) { toast.error("请输入分类名称"); return; }
    const body = { name: catFormName.trim(), parentId: catFormParentId || undefined, sort: Number(catFormSort) || 0 };
    if (catEditing) {
      const result = await mutate("/api/categories", "PUT", { id: catEditing.id, ...body });
      if (!result) return;
      toast.success("分类更新成功"); setCatDialogOpen(false); resetCatForm(); loadCategories();
    } else {
      const result = await mutate("/api/categories", "POST", body);
      if (!result) return;
      toast.success("分类创建成功"); setCatDialogOpen(false); resetCatForm(); loadCategories();
    }
  }

  async function handleDeleteCategory() {
    if (!catDeleteTarget) return;
    const res = await fetch(`/api/categories?id=${catDeleteTarget.id}`, { method: "DELETE" });
    const json = await res.json();
    if (json.success) { toast.success("分类已删除"); setCatDeleteTarget(null); loadCategories(); }
    else toast.error(json.error?.message || "删除失败");
  }

  return (
    <div className="shrink-0 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">课程分类</h3>
        <Button size="sm" onClick={openCatCreate}>新增分类</Button>
      </div>
      <div className="rounded-lg border overflow-y-auto" style={{ maxHeight: "240px" }}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>分类名称</TableHead>
              <TableHead>父分类</TableHead>
              <TableHead>排序</TableHead>
              <TableHead>操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {flatCategoriesForTable.length === 0 ? (
              <TableRow><TableCell colSpan={4} className="p-0"><EmptyState size="sm" icon={FolderTree} title="暂无分类" /></TableCell></TableRow>
            ) : flatCategoriesForTable.map(({ cat, parentName, isChild }) => (
              <TableRow key={cat.id}>
                <TableCell className={isChild ? "pl-8 text-muted-foreground" : "font-medium"}>
                  {isChild ? `└ ${cat.name}` : cat.name}
                </TableCell>
                <TableCell className="text-muted-foreground">{parentName || "-"}</TableCell>
                <TableCell>{cat.sort ?? 0}</TableCell>
                <TableCell>
                  <div className="flex gap-1">
                    <Button variant="ghost" size="sm" onClick={() => openCatEdit(cat, parentName ? categories.find(c => c.name === parentName)?.id : undefined)}>编辑</Button>
                    <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setCatDeleteTarget(cat)}>删除</Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <Dialog open={catDialogOpen} onOpenChange={(open) => { setCatDialogOpen(open); if (!open) resetCatForm(); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{catEditing ? "编辑分类" : "新增分类"}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">分类名称 *</label>
              <Input value={catFormName} onChange={(e) => setCatFormName(e.target.value)} placeholder="请输入分类名称" />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">父分类</label>
              <Select value={catFormParentId || "none"} onValueChange={(v) => setCatFormParentId(v === "none" ? "" : v)}>
                <SelectTrigger><SelectValue placeholder="无（顶级分类）" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">无（顶级分类）</SelectItem>
                  {categories.filter(c => c.id !== catEditing?.id).map((cat) => (
                    <SelectItem key={cat.id} value={cat.id}>{cat.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">排序</label>
              <Input type="number" value={catFormSort} onChange={(e) => setCatFormSort(e.target.value)} placeholder="0" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCatDialogOpen(false)}>取消</Button>
            <Button onClick={handleCatSubmit}>{catEditing ? "保存" : "创建"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!catDeleteTarget} onOpenChange={(open) => !open && setCatDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除分类</AlertDialogTitle>
            <AlertDialogDescription>确定删除分类「{catDeleteTarget?.name}」吗？有子分类或关联课程时无法删除。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={handleDeleteCategory}>确认删除</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
