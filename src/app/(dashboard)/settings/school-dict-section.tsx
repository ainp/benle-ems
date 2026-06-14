"use client";
import { School } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";

import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useMutation } from "@/hooks/use-fetch";
import { toast } from "sonner";
import type { SchoolDictRow } from "./settings-types";
import { SchoolDictFormDialog } from "./school-dict-form-dialog";
import { SchoolDictImportDialog } from "./school-dict-import-dialog";

export function SchoolDictSection() {
  const [schools, setSchools] = useState<SchoolDictRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [keyword, setKeyword] = useState("");
  const [filterCity, setFilterCity] = useState("");
  const [filterDistrict, setFilterDistrict] = useState("");
  const [filterLevel, setFilterLevel] = useState("");
  const [cities, setCities] = useState<string[]>([]);
  const [districts, setDistricts] = useState<string[]>([]);
  const { mutate } = useMutation();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<SchoolDictRow | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SchoolDictRow | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  useEffect(() => {
    fetch("/api/school-dicts?cities=true").then((r) => r.json()).then((j) => {
      if (j.success) setCities(j.data);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (filterCity) {
      fetch(`/api/school-dicts?districts=${encodeURIComponent(filterCity)}`).then((r) => r.json()).then((j) => {
        if (j.success) setDistricts(j.data);
      }).catch(() => {});
    } else {
      setDistricts([]);
    }
    setFilterDistrict("");
  }, [filterCity]);

  const loadSchools = useCallback(() => {
    setLoading(true);
    const params = new URLSearchParams({ page: String(page), pageSize: "20" });
    if (keyword) params.set("keyword", keyword);
    if (filterCity) params.set("city", filterCity);
    if (filterDistrict) params.set("district", filterDistrict);
    if (filterLevel) params.set("level", filterLevel);
    fetch(`/api/school-dicts?${params}`).then((r) => r.json()).then((j) => {
      if (j.success) { setSchools(j.data); setTotal(j.meta?.total ?? j.total ?? 0); }
    }).finally(() => setLoading(false));
  }, [page, keyword, filterCity, filterDistrict, filterLevel]);

  useEffect(() => { loadSchools(); }, [loadSchools]);

  function openCreate() { setEditing(null); setDialogOpen(true); }
  function openEdit(s: SchoolDictRow) { setEditing(s); setDialogOpen(true); }

  async function handleDelete() {
    if (!deleteTarget) return;
    const result = await mutate(`/api/school-dicts?id=${deleteTarget.id}`, "DELETE");
    if (result) { toast.success("已删除"); setDeleteTarget(null); loadSchools(); }
  }

  function handleImportSuccess() {
    loadSchools();
    // 导入新城市/学校后强制绕过浏览器缓存
    fetch("/api/school-dicts?cities=true", { cache: "reload" }).then((r) => r.json()).then((j) => {
      if (j.success) setCities(j.data);
    }).catch(() => {});
  }

  const pageSize = 20;
  const totalPages = Math.ceil(total / pageSize);

  return (
    <div className="h-full flex flex-col gap-4">
      <div className="shrink-0 flex flex-wrap items-center gap-3">
        <Select value={filterCity || "__all__"} onValueChange={(v) => { setFilterCity(v === "__all__" ? "" : v); setPage(1); }}>
          <SelectTrigger className="w-28"><SelectValue placeholder="城市" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">全部城市</SelectItem>
            {cities.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
          </SelectContent>
        </Select>
        {districts.length > 0 && (
          <Select value={filterDistrict || "__all__"} onValueChange={(v) => { setFilterDistrict(v === "__all__" ? "" : v); setPage(1); }}>
            <SelectTrigger className="w-32"><SelectValue placeholder="区划" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">全部区划</SelectItem>
              {districts.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
            </SelectContent>
          </Select>
        )}
        <Select value={filterLevel || "__all__"} onValueChange={(v) => { setFilterLevel(v === "__all__" ? "" : v); setPage(1); }}>
          <SelectTrigger className="w-28"><SelectValue placeholder="类型" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">全部类型</SelectItem>
            <SelectItem value="幼儿园">幼儿园</SelectItem>
            <SelectItem value="小学">小学</SelectItem>
            <SelectItem value="初中">初中</SelectItem>
          </SelectContent>
        </Select>
        <Input placeholder="搜索学校名称..." value={keyword} onChange={(e) => setKeyword(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { setPage(1); loadSchools(); } }} className="max-w-48" />
        <p className="text-sm text-muted-foreground">共 {total} 条</p>
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="outline" asChild>
            <a href="/api/school-dicts/template" download="学校字典模板.xlsx">下载模板</a>
          </Button>
          <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}>导入</Button>
          <Button size="sm" onClick={openCreate}>新增学校</Button>
        </div>
      </div>

      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : (
        <div className="rounded-lg border flex-1 min-h-0 overflow-y-auto" style={{ maxHeight: "calc(100vh - 360px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>学校名称</TableHead>
                <TableHead>城市</TableHead>
                <TableHead>类型</TableHead>
                <TableHead>区划</TableHead>
                <TableHead className="max-w-48">地址</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {schools.length === 0 ? (
                <TableRow><TableCell colSpan={6} className="p-0"><EmptyState size="sm" icon={School} title="暂无数据" /></TableCell></TableRow>
              ) : schools.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="font-medium">{s.name}</TableCell>
                  <TableCell>{s.city}</TableCell>
                  <TableCell><Badge variant="outline">{s.level}</Badge></TableCell>
                  <TableCell>{s.district}</TableCell>
                  <TableCell className="max-w-48 truncate text-xs">{s.address ?? "-"}</TableCell>
                  <TableCell>
                    <div className="flex gap-1">
                      <Button variant="ghost" size="sm" onClick={() => openEdit(s)}>编辑</Button>
                      <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setDeleteTarget(s)}>删除</Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {totalPages > 1 && (
        <div className="shrink-0 flex justify-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>上一页</Button>
          <span className="text-sm text-muted-foreground leading-8">{page} / {totalPages}</span>
          <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>下一页</Button>
        </div>
      )}

      <SchoolDictFormDialog open={dialogOpen} onOpenChange={setDialogOpen} editing={editing} onSuccess={loadSchools} />
      <SchoolDictImportDialog open={importOpen} onOpenChange={setImportOpen} onSuccess={handleImportSuccess} />

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除</AlertDialogTitle>
            <AlertDialogDescription>确定要删除「{deleteTarget?.name}」吗？如果该条目已被校区启用则无法删除。</AlertDialogDescription>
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
