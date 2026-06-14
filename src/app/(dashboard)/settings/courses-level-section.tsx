"use client";
import { Layers } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";

import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";

interface ClassLevelRow {
  id: string;
  label: string;
  value: string;
  sort: number;
  status: number; // 1=启用 0=停用
  remark: string | null;
}

export function CoursesLevelSection() {
  const [levels, setLevels] = useState<ClassLevelRow[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<ClassLevelRow | null>(null);
  const [formName, setFormName] = useState("");
  const [formSort, setFormSort] = useState("0");
  const [formStatus, setFormStatus] = useState(true);
  const [formRemark, setFormRemark] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<ClassLevelRow | null>(null);
  const { mutate } = useMutation();

  const loadLevels = useCallback(() => {
    fetch("/api/class-levels").then((r) => r.json()).then((j) => {
      if (j.success) setLevels(j.data);
    });
  }, []);

  useEffect(() => { loadLevels(); }, [loadLevels]);

  function resetForm() {
    setFormName(""); setFormSort("0"); setFormStatus(true); setFormRemark(""); setEditing(null);
  }
  function openCreate() { resetForm(); setDialogOpen(true); }
  function openEdit(lv: ClassLevelRow) {
    setEditing(lv);
    setFormName(lv.value);
    setFormSort(String(lv.sort ?? 0));
    setFormStatus(lv.status === 1);
    setFormRemark(lv.remark ?? "");
    setDialogOpen(true);
  }

  async function handleSubmit() {
    const name = formName.trim();
    if (!name) { toast.error("请输入级别名称"); return; }
    const body = {
      name,
      sort: Number(formSort) || 0,
      status: formStatus ? 1 : 0,
      remark: formRemark.trim() || null,
    };
    if (editing) {
      const res = await mutate("/api/class-levels", "PUT", { id: editing.id, ...body });
      if (!res) return;
      toast.success("级别更新成功"); setDialogOpen(false); resetForm(); loadLevels();
    } else {
      const res = await mutate("/api/class-levels", "POST", body);
      if (!res) return;
      toast.success("级别创建成功"); setDialogOpen(false); resetForm(); loadLevels();
    }
  }

  async function toggleStatus(lv: ClassLevelRow) {
    const next = lv.status === 1 ? 0 : 1;
    const res = await mutate("/api/class-levels", "PUT", { id: lv.id, status: next });
    if (!res) return;
    toast.success(next === 1 ? "已启用" : "已停用"); loadLevels();
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    const res = await fetch(`/api/class-levels?id=${deleteTarget.id}`, { method: "DELETE" });
    const json = await res.json();
    if (json.success) { toast.success("级别已删除"); setDeleteTarget(null); loadLevels(); }
    else toast.error(json.error?.message || "删除失败");
  }

  return (
    <div className="shrink-0 space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-medium">课程级别</h3>
        <Button size="sm" onClick={openCreate}>新增级别</Button>
      </div>
      <div className="rounded-lg border overflow-y-auto" style={{ maxHeight: "240px" }}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-24">排序</TableHead>
              <TableHead>名称</TableHead>
              <TableHead className="w-24">状态</TableHead>
              <TableHead>备注</TableHead>
              <TableHead className="w-40">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {levels.length === 0 ? (
              <TableRow><TableCell colSpan={5} className="p-0"><EmptyState size="sm" icon={Layers} title="暂无级别" /></TableCell></TableRow>
            ) : levels.map((lv) => (
              <TableRow key={lv.id}>
                <TableCell>{lv.sort}</TableCell>
                <TableCell className="font-medium">{lv.value}</TableCell>
                <TableCell>
                  <button
                    type="button"
                    onClick={() => toggleStatus(lv)}
                    className="cursor-pointer"
                    title={lv.status === 1 ? "点击停用" : "点击启用"}
                  >
                    <Badge variant={lv.status === 1 ? "default" : "secondary"}>
                      {lv.status === 1 ? "启用" : "停用"}
                    </Badge>
                  </button>
                </TableCell>
                <TableCell className="text-muted-foreground text-sm">{lv.remark || "-"}</TableCell>
                <TableCell>
                  <div className="flex gap-1">
                    <Button variant="ghost" size="sm" onClick={() => openEdit(lv)}>编辑</Button>
                    <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setDeleteTarget(lv)}>删除</Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <Dialog open={dialogOpen} onOpenChange={(open) => { setDialogOpen(open); if (!open) resetForm(); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{editing ? "编辑级别" : "新增级别"}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <label className="text-sm font-medium">名称 *</label>
              <Input value={formName} onChange={(e) => setFormName(e.target.value)} placeholder="例如: KP1" />
              {editing && (
                <p className="text-xs text-muted-foreground">改名将自动更新所有已使用该级别的班级</p>
              )}
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">排序</label>
              <Input type="number" value={formSort} onChange={(e) => setFormSort(e.target.value)} placeholder="0" />
            </div>
            <div className="flex items-center justify-between">
              <label className="text-sm font-medium">启用</label>
              <Switch checked={formStatus} onCheckedChange={setFormStatus} />
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium">备注</label>
              <Textarea value={formRemark} onChange={(e) => setFormRemark(e.target.value)} placeholder="可选" rows={3} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialogOpen(false)}>取消</Button>
            <Button onClick={handleSubmit}>{editing ? "保存" : "创建"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => !open && setDeleteTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除级别</AlertDialogTitle>
            <AlertDialogDescription>确定删除级别「{deleteTarget?.value}」吗？被班级使用时无法删除，可改为停用。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete}>确认删除</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
