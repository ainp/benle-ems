"use client";
import { BookOpen } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";

import { useEffect, useMemo, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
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
import { formatMoney } from "@/lib/money";
import type { CourseRow, CategoryOption } from "./settings-types";
import { CoursesSkuDialog } from "./courses-sku-dialog";

export function CoursesListSection() {
  const [courses, setCourses] = useState<CourseRow[]>([]);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingCourse, setEditingCourse] = useState<CourseRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CourseRow | null>(null);
  const [skuDialogOpen, setSkuDialogOpen] = useState(false);
  const [skuCourse, setSkuCourse] = useState<CourseRow | null>(null);
  // 旧系统迁移来大量下架课程，默认隐藏（与「课程分类→隐藏历史分类」同款交互）
  const [hideOffline, setHideOffline] = useState(true);
  const { mutate } = useMutation();
  const [formName, setFormName] = useState("");
  const [formCategoryId, setFormCategoryId] = useState("");
  const [formDescription, setFormDescription] = useState("");

  const offlineCount = useMemo(() => courses.filter((c) => c.status === 0).length, [courses]);
  const visibleCourses = useMemo(
    () => (hideOffline ? courses.filter((c) => c.status === 1) : courses),
    [courses, hideOffline],
  );

  const flatCategories = categories.flatMap((c) =>
    c.children && c.children.length > 0
      ? [{ ...c, isChild: false }, ...c.children.map((ch) => ({ ...ch, isChild: true }))]
      : [{ ...c, isChild: false }]
  );

  const loadCourses = useCallback(() => {
    setLoading(true);
    fetch("/api/courses?pageSize=100").then((r) => r.json())
      .then((json) => { if (json.success) setCourses(json.data); })
      .finally(() => setLoading(false));
  }, []);

  const loadCategories = useCallback(() => {
    fetch("/api/categories").then((r) => r.json()).then((j) => {
      if (j.success) setCategories(j.data);
    });
  }, []);

  useEffect(() => { loadCourses(); }, [loadCourses]);
  useEffect(() => { loadCategories(); }, [loadCategories]);

  function resetForm() {
    setFormName(""); setFormCategoryId(""); setFormDescription("");
    setEditingCourse(null);
  }
  function openCreate() { resetForm(); loadCategories(); setDialogOpen(true); }
  function openEdit(course: CourseRow) {
    setEditingCourse(course); setFormName(course.name);
    setFormCategoryId(course.category.id);
    setFormDescription(course.description || "");
    loadCategories(); setDialogOpen(true);
  }

  async function handleSubmit() {
    if (!formName.trim() || !formCategoryId) { toast.error("请填写课程名称和分类"); return; }
    const body = {
      name: formName.trim(),
      categoryId: formCategoryId,
      description: formDescription.trim() || undefined,
    };
    const url = editingCourse ? `/api/courses/${editingCourse.id}` : "/api/courses";
    const result = await mutate(url, editingCourse ? "PUT" : "POST", body);
    if (!result) return;
    toast.success(editingCourse ? "课程更新成功" : "课程创建成功"); setDialogOpen(false); resetForm(); loadCourses();
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const result = await mutate(`/api/courses/${deleteTarget.id}`, "DELETE");
    if (!result) return;
    toast.success("课程已删除"); setDeleteTarget(null); loadCourses();
  }

  async function handleToggleStatus(course: CourseRow) {
    const next = course.status === 1 ? 0 : 1;
    const action = next === 1 ? "上架" : "下架";
    if (next === 0) {
      if (!confirm(`确定将课程「${course.name}」下架吗？\n\n• 销售将无法新建此课程的订单\n• 已成交订单 / 班级 / 课时不受影响`)) return;
    } else {
      if (!confirm(`确定将课程「${course.name}」重新上架吗？销售将可以新建此课程的订单。`)) return;
    }
    const result = await mutate(`/api/courses/${course.id}`, "PUT", { status: next });
    if (!result) return;
    toast.success(`课程已${action}`);
    loadCourses();
  }

  function handleSkuChange() {
    loadCourses();
    if (skuCourse) {
      fetch(`/api/courses/${skuCourse.id}`).then((r) => r.json()).then((json) => {
        if (json.success) setSkuCourse(json.data);
      });
    }
  }

  return (
    <>
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">课程列表</h3>
        <Button size="sm" onClick={openCreate}>新增课程</Button>
      </div>
      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : (
        <div className="rounded-lg border flex-1 min-h-0 overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>课程名称</TableHead>
                <TableHead>分类</TableHead>
                <TableHead>课时规格</TableHead>
                <TableHead>班级/订单</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleCourses.length === 0 ? (
                <TableRow><TableCell colSpan={6} className="p-0">
                  <EmptyState
                    size="sm"
                    icon={BookOpen}
                    title={courses.length === 0 ? "暂无课程" : "当前无上架课程"}
                    description={courses.length === 0 ? undefined : "关闭「隐藏下架」可查看下架课程"}
                  />
                </TableCell></TableRow>
              ) : visibleCourses.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="font-medium">{c.name}</TableCell>
                  <TableCell>{c.category.name}</TableCell>
                  <TableCell>
                    <div className="space-y-0.5">
                      {c.skus.length === 0 ? <span className="text-xs text-muted-foreground">无</span> : c.skus.map((sku) => {
                        const hasA = sku.price != null;
                        const hasB = sku.priceB != null;
                        let priceLabel: string;
                        if (hasA && hasB) priceLabel = `${formatMoney(sku.price as number)} / ${formatMoney(sku.priceB as number)}`;
                        else if (hasA) priceLabel = `${formatMoney(sku.price as number)}（仅标准档）`;
                        else if (hasB) priceLabel = `${formatMoney(sku.priceB as number)}（仅优惠档）`;
                        else priceLabel = "—（未配置价格）";
                        return (
                          <div key={sku.id} className="text-xs">
                            {sku.name || `${sku.period}课时包`} · {priceLabel} · {sku.period}节
                          </div>
                        );
                      })}
                    </div>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">{c._count.classes}班 / {c._count.orderItems}单</TableCell>
                  <TableCell>
                    <button
                      type="button"
                      onClick={() => handleToggleStatus(c)}
                      className="cursor-pointer"
                      title={c.status === 1 ? "点击下架" : "点击上架"}
                    >
                      <Badge variant={c.status === 1 ? "default" : "secondary"}>
                        {c.status === 1 ? "上架" : "下架"}
                      </Badge>
                    </button>
                  </TableCell>
                  <TableCell>
                    <div className="flex gap-1">
                      <Button variant="ghost" size="sm" onClick={() => openEdit(c)}>编辑</Button>
                      <Button variant="ghost" size="sm" onClick={() => { setSkuCourse(c); setSkuDialogOpen(true); }}>规格</Button>
                      <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setDeleteTarget(c)}>删除</Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {!loading && courses.length > 0 && (
        <div className="flex shrink-0 items-center justify-between px-1 text-xs text-muted-foreground">
          <label className="flex cursor-pointer items-center gap-2">
            <Switch checked={hideOffline} onCheckedChange={setHideOffline} className="scale-90" />
            隐藏下架{offlineCount > 0 ? `（${offlineCount}）` : ""}
          </label>
          <span className="tabular-nums">共 {visibleCourses.length} 门课程</span>
        </div>
      )}

      <Dialog open={dialogOpen} onOpenChange={(open) => { setDialogOpen(open); if (!open) resetForm(); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{editingCourse ? "编辑课程" : "新增课程"}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">课程名称 *</label>
              <Input value={formName} onChange={(e) => setFormName(e.target.value)} placeholder="请输入课程名称" />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">课程分类 *</label>
              <Select value={formCategoryId} onValueChange={setFormCategoryId}>
                <SelectTrigger><SelectValue placeholder="请选择分类" /></SelectTrigger>
                <SelectContent>
                  {flatCategories.map((cat) => (
                    <SelectItem key={cat.id} value={cat.id} className={cat.isChild ? "pl-6" : "font-medium"}>
                      {cat.isChild ? `└ ${cat.name}` : cat.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">课程描述</label>
              <Input value={formDescription} onChange={(e) => setFormDescription(e.target.value)} placeholder="课程简介" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>取消</Button>
            <Button onClick={handleSubmit}>{editingCourse ? "保存" : "创建"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <CoursesSkuDialog course={skuCourse} open={skuDialogOpen} onOpenChange={setSkuDialogOpen} onSkuChange={handleSkuChange} />

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除课程</AlertDialogTitle>
            <AlertDialogDescription>确定要删除课程「{deleteTarget?.name}」吗？删除后该课程下的所有规格也将被删除。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">删除</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
