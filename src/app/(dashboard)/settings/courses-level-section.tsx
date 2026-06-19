"use client";
import { Layers, Plus, Pencil, Trash2 } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";

import { useEffect, useState, useCallback } from "react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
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
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-sm font-medium">课程级别</h3>
          <p className="mt-0.5 text-xs text-muted-foreground">班级级别选项，统一在此维护</p>
        </div>
        <Button size="sm" className="shrink-0" onClick={openCreate}>
          <Plus className="h-4 w-4" />新增级别
        </Button>
      </div>

      <div className="max-h-[360px] divide-y overflow-y-auto rounded-lg border">
        {levels.length === 0 ? (
          <EmptyState size="sm" icon={Layers} title="暂无级别" />
        ) : (
          levels.map((lv) => (
            <div
              key={lv.id}
              className="group/row flex items-center gap-3 px-3 py-2 transition-colors hover:bg-accent/60"
            >
              <span className="inline-flex shrink-0 items-center rounded-md border bg-muted/50 px-2 py-0.5 font-mono text-xs font-medium">
                {lv.value}
              </span>
              <button
                type="button"
                onClick={() => toggleStatus(lv)}
                className="shrink-0 cursor-pointer"
                title={lv.status === 1 ? "点击停用" : "点击启用"}
              >
                <Badge variant={lv.status === 1 ? "success" : "secondary"}>
                  {lv.status === 1 ? "启用" : "停用"}
                </Badge>
              </button>
              <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                {lv.remark || ""}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">排序 {lv.sort}</span>
              <div className="flex shrink-0 items-center gap-1">
                <LevelAction title="编辑" icon={Pencil} onClick={() => openEdit(lv)} />
                <LevelAction title="删除" icon={Trash2} destructive onClick={() => setDeleteTarget(lv)} />
              </div>
            </div>
          ))
        )}
      </div>

      {levels.length > 0 && (
        <div className="px-1 text-right text-xs text-muted-foreground tabular-nums">
          共 {levels.length} 个级别
        </div>
      )}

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

/** 行内操作：默认低调（muted），hover 行时升亮，与课程分类一致。 */
function LevelAction({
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
