"use client";

import { useEffect, useState, useCallback } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Plus, Trash2, Users } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { toast } from "sonner";
import { EnrollStudentDialog } from "./enroll-student-dialog";
import type { StudentRow } from "./class-detail-types";

interface StudentListProps {
  classId: string;
  campusId: string;
  maxStudent: number;
  deduct: number;
  courseId: string;
  courseName: string;
  season: string | null;
  seasonYear: number | null;
  // 现行体系班级（双账户）：绑品类 + 账户类型
  categoryId?: string | null;
  accountType?: string | null;
  accountLabel?: string | null;
}

export function StudentList({ classId, campusId, maxStudent, deduct, courseId, courseName, season, seasonYear, categoryId, accountType, accountLabel }: StudentListProps) {
  const [students, setStudents] = useState<StudentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [enrollDialogOpen, setEnrollDialogOpen] = useState(false);

  const loadStudents = useCallback(() => {
    setLoading(true);
    fetch(`/api/classes/${classId}/students`)
      .then((r) => r.json())
      .then((j) => { if (j.success) setStudents(j.data); })
      .finally(() => setLoading(false));
  }, [classId]);

  useEffect(() => { loadStudents(); }, [loadStudents]);

  async function handleRemove(s: StudentRow) {
    if (!confirm(`确定将「${s.name}」从班级中移除吗？`)) return;
    const res = await fetch(`/api/classes/${classId}/students/${s.id}`, { method: "DELETE" });
    const j = await res.json();
    if (j.success) {
      toast.success("已移除");
      loadStudents();
    } else {
      toast.error(j.error?.message || "移除失败");
    }
  }

  if (loading && students.length === 0) return <p className="text-center py-8 text-muted-foreground">加载中...</p>;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted-foreground">共 {students.length} 名学生</p>
        <Button size="sm" onClick={() => setEnrollDialogOpen(true)}>
          <Plus className="mr-1 h-3 w-3" />添加学生
        </Button>
      </div>

      {students.length === 0 ? (
        <EmptyState size="sm" icon={Users} title="暂无学生" description="点击上方按钮将学生加入班级" />
      ) : (
        <div className="rounded-lg border overflow-y-auto" style={{ maxHeight: "calc(100vh - 360px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>学生姓名</TableHead>
                <TableHead>手机号</TableHead>
                <TableHead className="text-center">总课时</TableHead>
                <TableHead className="text-center">剩余课时</TableHead>
                <TableHead className="text-center">状态</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {students.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="font-medium">{s.name}</TableCell>
                  <TableCell className="text-sm">{s.mobile || "-"}</TableCell>
                  <TableCell className="text-center">{s.totalPeriod}</TableCell>
                  <TableCell className="text-center">{s.remainPeriod}</TableCell>
                  <TableCell className="text-center">
                    <Badge variant={s.remainPeriod > 0 ? "default" : "secondary"}>
                      {s.remainPeriod > 0 ? "在读" : "已耗尽"}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" title="移除"
                      onClick={() => handleRemove(s)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <EnrollStudentDialog
        open={enrollDialogOpen}
        onOpenChange={setEnrollDialogOpen}
        classId={classId}
        campusId={campusId}
        existingStudentIds={students.map((s) => s.id)}
        maxStudent={maxStudent}
        enrolledCount={students.length}
        deduct={deduct}
        courseId={courseId}
        courseName={courseName}
        season={season}
        seasonYear={seasonYear}
        categoryId={categoryId}
        accountType={accountType}
        accountLabel={accountLabel}
        onSuccess={loadStudents}
      />
    </div>
  );
}
