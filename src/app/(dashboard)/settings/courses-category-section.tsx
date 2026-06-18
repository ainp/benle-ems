"use client";
import { FolderTree, ChevronRight, Search, Plus, Pencil, Trash2 } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";

import { useEffect, useMemo, useState, useCallback } from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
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

/** 废弃命名约定：名称含「历史」前缀的为历史分类，默认折叠隐藏。 */
const isHistory = (name: string) => name.includes("历史");

export function CoursesCategorySection() {
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [search, setSearch] = useState("");
  const [hideHistory, setHideHistory] = useState(true);
  // 默认全部展开；只记录被用户手动折叠的顶级分类 id（搜索时一律强制展开）
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());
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

  const kw = search.trim().toLowerCase();
  const searching = kw.length > 0;
  const historyCount = useMemo(
    () => categories.filter((c) => isHistory(c.name)).length,
    [categories],
  );

  // 过滤 + 分组：顶级分类作为分组头，子分类挂其下。
  const groups = useMemo(() => {
    const result: { parent: CategoryOption; children: CategoryOption[] }[] = [];
    for (const parent of categories) {
      if (hideHistory && isHistory(parent.name)) continue;
      const allChildren = (parent.children ?? []).filter(
        (c) => !(hideHistory && isHistory(c.name)),
      );
      const parentMatch = !searching || parent.name.toLowerCase().includes(kw);
      const matchedChildren = searching
        ? allChildren.filter((c) => c.name.toLowerCase().includes(kw))
        : allChildren;
      // 父名命中则展示全部子分类；否则仅展示命中的子分类
      const childrenToShow = parentMatch ? allChildren : matchedChildren;
      if (!parentMatch && matchedChildren.length === 0) continue;
      result.push({ parent, children: childrenToShow });
    }
    return result;
  }, [categories, hideHistory, searching, kw]);

  const visibleCount = useMemo(
    () => groups.reduce((sum, g) => sum + 1 + g.children.length, 0),
    [groups],
  );

  function toggleCollapse(id: string) {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function resetCatForm() { setCatFormName(""); setCatFormParentId(""); setCatFormSort("0"); setCatEditing(null); }
  function openCatCreate(parentId?: string) {
    resetCatForm();
    if (parentId) setCatFormParentId(parentId);
    setCatDialogOpen(true);
  }
  function openCatEdit(cat: CategoryOption, parentId?: string) {
    setCatEditing(cat); setCatFormName(cat.name);
    // parentId 由树遍历时直接带入（顶级=undefined，子级=其父 id），不再按名字反查，避免同名父分类错位
    setCatFormParentId(parentId || ""); setCatFormSort(String(cat.sort ?? 0));
    setCatDialogOpen(true);
  }

  async function handleCatSubmit() {
    if (!catFormName.trim()) { toast.error("请输入分类名称"); return; }
    const name = catFormName.trim();
    const sort = Number(catFormSort) || 0;
    if (catEditing) {
      // PUT 不走 schema 校验：显式传 null 才能把分类移回顶级（undefined 会被 JSON 丢弃）
      const result = await mutate("/api/categories", "PUT", {
        id: catEditing.id, name, sort, parentId: catFormParentId || null,
      });
      if (!result) return;
      toast.success("分类更新成功"); setCatDialogOpen(false); resetCatForm(); loadCategories();
    } else {
      // POST 走 createCategorySchema（parentId 仅接受 string|undefined）
      const result = await mutate("/api/categories", "POST", {
        name, sort, parentId: catFormParentId || undefined,
      });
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
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-medium">课程分类</h3>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索分类"
              className="h-8 w-44 pl-8"
            />
          </div>
          <Button size="sm" onClick={() => openCatCreate()}>
            <Plus className="h-4 w-4" />新增分类
          </Button>
        </div>
      </div>

      <div className="max-h-[60vh] divide-y overflow-y-auto rounded-lg border">
        {groups.length === 0 ? (
          <EmptyState
            size="sm"
            icon={FolderTree}
            title={searching ? "未找到匹配分类" : "暂无分类"}
            description={searching ? "换个关键词试试" : undefined}
          />
        ) : (
          groups.map(({ parent, children }) => {
            const expanded = searching || !collapsedIds.has(parent.id);
            const childCount = (parent.children ?? []).length;
            return (
              <div key={parent.id}>
                {/* 分组头（顶级分类） */}
                <div className="group/row flex items-center gap-2 px-3 py-2 transition-colors hover:bg-accent/60">
                  {childCount > 0 ? (
                    <button
                      type="button"
                      onClick={() => toggleCollapse(parent.id)}
                      className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground"
                      aria-label={expanded ? "折叠" : "展开"}
                    >
                      <ChevronRight className={cn("h-4 w-4 transition-transform", expanded && "rotate-90")} />
                    </button>
                  ) : (
                    <span className="h-5 w-5 shrink-0" />
                  )}
                  <span className="truncate font-medium">{parent.name}</span>
                  {childCount > 0 && (
                    <Badge variant="secondary" className="h-5 px-1.5 text-[11px] font-normal tabular-nums">
                      {childCount}
                    </Badge>
                  )}
                  {isHistory(parent.name) && (
                    <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-normal text-muted-foreground">
                      历史
                    </Badge>
                  )}
                  <div className="ml-auto flex items-center gap-1">
                    <span className="mr-1 text-xs text-muted-foreground tabular-nums">排序 {parent.sort ?? 0}</span>
                    <RowAction title="新增子分类" icon={Plus} onClick={() => openCatCreate(parent.id)} />
                    <RowAction title="编辑" icon={Pencil} onClick={() => openCatEdit(parent)} />
                    <RowAction title="删除" icon={Trash2} destructive onClick={() => setCatDeleteTarget(parent)} />
                  </div>
                </div>

                {/* 子分类 */}
                {expanded && children.map((child, i) => (
                  <div
                    key={child.id}
                    className="group/row flex items-center gap-2 py-2 pl-3 pr-3 transition-colors hover:bg-accent/60"
                  >
                    <span className="ml-5 select-none font-mono text-xs text-muted-foreground/60">
                      {i === children.length - 1 ? "└─" : "├─"}
                    </span>
                    <span className="truncate text-muted-foreground">{child.name}</span>
                    {isHistory(child.name) && (
                      <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-normal text-muted-foreground">
                        历史
                      </Badge>
                    )}
                    <div className="ml-auto flex items-center gap-1">
                      <span className="mr-1 text-xs text-muted-foreground tabular-nums">排序 {child.sort ?? 0}</span>
                      <RowAction title="编辑" icon={Pencil} onClick={() => openCatEdit(child, parent.id)} />
                      <RowAction title="删除" icon={Trash2} destructive onClick={() => setCatDeleteTarget(child)} />
                    </div>
                  </div>
                ))}
              </div>
            );
          })
        )}
      </div>

      <div className="flex items-center justify-between px-1 text-xs text-muted-foreground">
        <label className="flex cursor-pointer items-center gap-2">
          <Switch checked={hideHistory} onCheckedChange={setHideHistory} className="scale-90" />
          隐藏历史分类{historyCount > 0 ? `（${historyCount}）` : ""}
        </label>
        <span className="tabular-nums">共 {visibleCount} 类</span>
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

/** 行内操作：默认低调（muted），hover 行时升亮，降低视觉噪音。 */
function RowAction({
  title, icon: Icon, onClick, destructive,
}: {
  title: string;
  icon: typeof Plus;
  onClick: () => void;
  destructive?: boolean;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      className={cn(
        "flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground/70 transition-colors",
        "hover:bg-background focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        destructive ? "hover:text-destructive" : "hover:text-foreground",
      )}
    >
      <Icon className="h-4 w-4" />
    </button>
  );
}
