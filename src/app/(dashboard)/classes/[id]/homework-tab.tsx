"use client";

import { useState, useCallback, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Plus, BookOpen, Eye, Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { HomeworkCreateDialog, type HomeworkEditData } from "./homework-create-dialog";
import { HomeworkDetailDialog, type HomeworkDetail } from "./homework-detail-dialog";

interface HomeworkRow {
  id: string;
  title: string;
  content: string | null;
  contentFormat: number;
  expiryDate: string | null;
  status: number;
  scheduleId: string | null;
  requireImage: boolean;
  requireAudio: boolean;
  requireVideo: boolean;
  createdAt: string;
  creator: { id: string; nickname: string } | null;
  schedule: { id: string; scheduleDate: string; startTime: string } | null;
  _count: { students: number };
  submittedCount: number;
  gradedCount: number;
  /** 已分配学生 ID（用于编辑模式回显） */
  studentIds?: string[];
}

const HW_STATUS: Record<number, { label: string; variant: "outline" | "default" | "secondary" | "destructive" }> = {
  0: { label: "草稿", variant: "outline" },
  1: { label: "已发布", variant: "default" },
  2: { label: "已关闭", variant: "secondary" },
};

interface HomeworkTabProps {
  classId: string;
  onCountChange?: () => void;
}

export function HomeworkTab({ classId, onCountChange }: HomeworkTabProps) {
  const [homeworks, setHomeworks] = useState<HomeworkRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<number | "all">("all");
  const [createOpen, setCreateOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [editData, setEditData] = useState<HomeworkEditData | null>(null);

  const loadHomeworks = useCallback(() => {
    const statusParam = statusFilter !== "all" ? `&status=${statusFilter}` : "";
    fetch(`/api/homeworks?classId=${classId}&page=${page}&pageSize=20${statusParam}`)
      .then((r) => r.json())
      .then((j) => {
        if (j.success) {
          setHomeworks(j.data);
          setTotal(j.meta?.total || 0);
          onCountChange?.();
        }
      });
  }, [classId, page, statusFilter, onCountChange]);

  useEffect(() => { loadHomeworks(); }, [loadHomeworks]);

  const totalPages = Math.ceil(total / 20);

  async function handleDelete(id: string, title: string) {
    if (!confirm(`确定删除作业「${title}」？`)) return;
    const res = await fetch(`/api/homeworks/${id}`, { method: "DELETE" });
    const j = await res.json();
    if (j.success) {
      toast.success("已删除");
      loadHomeworks();
    } else {
      toast.error(j.error?.message || "删除失败");
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex gap-1">
          {([
            { value: "all" as const, label: "全部" },
            { value: 1, label: "已发布" },
            { value: 0, label: "草稿" },
            { value: 2, label: "已关闭" },
          ] as const).map((tab) => (
            <Button
              key={String(tab.value)}
              variant={statusFilter === tab.value ? "default" : "ghost"}
              size="sm"
              className="h-7 text-xs"
              onClick={() => { setStatusFilter(tab.value); setPage(1); }}
            >
              {tab.label}
            </Button>
          ))}
        </div>
        <Button size="sm" onClick={() => setCreateOpen(true)}>
          <Plus className="mr-2 h-4 w-4" />布置作业
        </Button>
      </div>

      {homeworks.length === 0 ? (
        <div className="text-center py-8">
          <BookOpen className="mx-auto h-10 w-10 text-muted-foreground/50" />
          <p className="mt-2 text-muted-foreground">暂无作业</p>
        </div>
      ) : (
        <div className="rounded-md border overflow-y-auto" style={{ maxHeight: "calc(100vh - 360px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>标题</TableHead>
                <TableHead>布置人</TableHead>
                <TableHead className="text-center">学生数</TableHead>
                <TableHead className="text-center">已提交</TableHead>
                <TableHead className="text-center">已批改</TableHead>
                <TableHead>截止日期</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>创建时间</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {homeworks.map((hw) => {
                const st = HW_STATUS[hw.status] || { label: "未知", variant: "outline" as const };
                return (
                  <TableRow key={hw.id}>
                    <TableCell className="font-medium max-w-[200px] truncate">{hw.title}</TableCell>
                    <TableCell className="text-sm">{hw.creator?.nickname || "-"}</TableCell>
                    <TableCell className="text-center">{hw._count.students}</TableCell>
                    <TableCell className="text-center">{hw.submittedCount}</TableCell>
                    <TableCell className="text-center">{hw.gradedCount}</TableCell>
                    <TableCell className="text-sm">
                      {hw.expiryDate ? new Date(hw.expiryDate).toLocaleDateString("zh-CN", { timeZone: "UTC" }) : "-"}
                    </TableCell>
                    <TableCell><Badge variant={st.variant}>{st.label}</Badge></TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {new Date(hw.createdAt).toLocaleDateString("zh-CN")}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" size="sm" className="h-7 text-xs"
                          onClick={() => { setDetailId(hw.id); setDetailOpen(true); }}>
                          <Eye className="mr-1 h-3 w-3" />查看
                        </Button>
                        <Button variant="ghost" size="sm" className="h-7 text-xs"
                          onClick={() => {
                            setEditData({
                              id: hw.id,
                              title: hw.title,
                              content: hw.content,
                              contentFormat: hw.contentFormat,
                              expiryDate: hw.expiryDate,
                              requireImage: hw.requireImage,
                              requireAudio: hw.requireAudio,
                              requireVideo: hw.requireVideo,
                              status: hw.status,
                              scheduleId: hw.scheduleId,
                              studentIds: hw.studentIds,
                            });
                            setCreateOpen(true);
                          }}>
                          <Pencil className="mr-1 h-3 w-3" />修改
                        </Button>
                        <Button variant="ghost" size="sm" className="h-7 text-xs text-destructive"
                          onClick={() => handleDelete(hw.id, hw.title)}>
                          <Trash2 className="mr-1 h-3 w-3" />删除
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex justify-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1}
            onClick={() => setPage((p) => p - 1)}>上一页</Button>
          <span className="flex items-center text-sm text-muted-foreground">{page} / {totalPages}</span>
          <Button variant="outline" size="sm" disabled={page >= totalPages}
            onClick={() => setPage((p) => p + 1)}>下一页</Button>
        </div>
      )}

      {/* 布置作业弹窗 */}
      <HomeworkCreateDialog
        open={createOpen}
        onOpenChange={(v) => { setCreateOpen(v); if (!v) setEditData(null); }}
        classId={classId}
        onCreated={loadHomeworks}
        editData={editData}
      />

      {/* 作业详情弹窗 */}
      {detailId && (
        <HomeworkDetailDialog
          open={detailOpen}
          onOpenChange={setDetailOpen}
          homeworkId={detailId}
          onUpdated={loadHomeworks}
          onEdit={(detail: HomeworkDetail) => {
            setEditData({
              id: detail.id,
              title: detail.title,
              content: detail.content,
              contentFormat: detail.contentFormat,
              expiryDate: detail.expiryDate,
              requireImage: detail.requireImage,
              requireAudio: detail.requireAudio,
              requireVideo: detail.requireVideo,
              status: detail.status,
              scheduleId: detail.schedule?.id || null,
              studentIds: detail.students.map((s) => s.student.id),
            });
            setCreateOpen(true);
          }}
        />
      )}
    </div>
  );
}
