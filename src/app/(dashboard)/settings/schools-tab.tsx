"use client";
import { School } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";

import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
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
import type { CampusSchoolRow } from "./settings-types";
import { SchoolsAddDialog } from "./schools-add-dialog";

export function SchoolsTab() {
  const [schools, setSchools] = useState<CampusSchoolRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CampusSchoolRow | null>(null);
  const [campusCity, setCampusCity] = useState("");
  const { mutate } = useMutation();
  const { campusId, campusName } = useCampusStore();

  const loadSchools = useCallback(() => {
    if (!campusId) return;
    setLoading(true);
    fetch(`/api/campus-schools?campusId=${campusId}`)
      .then((r) => r.json())
      .then((json) => { if (json.success) setSchools(json.data); })
      .finally(() => setLoading(false));
  }, [campusId]);

  useEffect(() => { loadSchools(); }, [loadSchools]);

  useEffect(() => {
    if (!campusId) return;
    fetch("/api/campuses?simple=true").then((r) => r.json()).then((j) => {
      if (j.success) {
        const c = j.data.find((item: { id: string; city?: string }) => item.id === campusId);
        setCampusCity(c?.city || "");
      }
    }).catch(() => {});
  }, [campusId]);

  async function handleDelete() {
    if (!deleteTarget) return;
    const result = await mutate(`/api/campus-schools?id=${deleteTarget.id}`, "DELETE");
    if (result) { toast.success("学校已移除"); setDeleteTarget(null); loadSchools(); }
  }

  return (
    <div className="h-full flex flex-col gap-4">
      <div className="shrink-0 flex items-center justify-between">
        <p className="text-sm text-muted-foreground">
          当前校区：<span className="font-medium text-foreground">{campusName || "-"}</span>
          {campusCity && <span className="ml-1">（{campusCity}）</span>}
        </p>
        <Button size="sm" onClick={() => setAddDialogOpen(true)}>添加学校</Button>
      </div>
      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : (
        <div className="rounded-lg border flex-1 min-h-0 overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-background">
              <TableRow>
                <TableHead>学校名称</TableHead>
                <TableHead>类型</TableHead>
                <TableHead>区划</TableHead>
                <TableHead>地址</TableHead>
                <TableHead>操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {schools.length === 0 ? (
                <TableRow><TableCell colSpan={5} className="p-0"><EmptyState size="sm" icon={School} title="暂无已启用学校" description="点击「添加学校」从字典中启用" /></TableCell></TableRow>
              ) : schools.map((cs) => (
                <TableRow key={cs.id}>
                  <TableCell className="font-medium">{cs.schoolDict.name}</TableCell>
                  <TableCell>{cs.schoolDict.level}</TableCell>
                  <TableCell>{cs.schoolDict.district}</TableCell>
                  <TableCell className="max-w-48 truncate">{cs.schoolDict.address ?? "-"}</TableCell>
                  <TableCell>
                    <Button variant="ghost" size="sm" className="text-destructive hover:text-destructive" onClick={() => setDeleteTarget(cs)}>移除</Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <SchoolsAddDialog open={addDialogOpen} onOpenChange={setAddDialogOpen}
        campusId={campusId ?? ""} campusName={campusName ?? ""} campusCity={campusCity} onSuccess={loadSchools} />

      <AlertDialog open={!!deleteTarget} onOpenChange={(open) => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认移除学校</AlertDialogTitle>
            <AlertDialogDescription>确定要从当前校区移除学校「{deleteTarget?.schoolDict.name}」吗？如有学生关联此学校则无法移除。</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">移除</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
