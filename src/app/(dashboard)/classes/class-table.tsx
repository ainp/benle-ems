"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Pencil, Trash2, School, Eye } from "lucide-react";
import type { ClassRow } from "./types";

// 班级列表表格组件的属性
interface ClassTableProps {
  classes: ClassRow[];
  loading: boolean;
  onEdit: (cls: ClassRow) => void;
  onDelete: (cls: ClassRow) => void;
}

export function ClassTable({ classes, loading, onEdit, onDelete }: ClassTableProps) {
  const router = useRouter();

  if (loading) {
    return <p className="text-center text-muted-foreground py-8">加载中...</p>;
  }

  if (classes.length === 0) {
    return (
      <div className="text-center py-16">
        <School className="mx-auto h-12 w-12 text-muted-foreground/50" />
        <p className="mt-4 text-muted-foreground">暂无班级</p>
      </div>
    );
  }

  return (
    <div className="rounded-md border overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>编号</TableHead>
            <TableHead>班级名称</TableHead>
            <TableHead>课程</TableHead>
            <TableHead>校区</TableHead>
            <TableHead>教师</TableHead>
            <TableHead className="text-center">排课数</TableHead>
            <TableHead>状态</TableHead>
            <TableHead className="text-right">操作</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {classes.map((cls) => (
            <TableRow key={cls.id}>
              <TableCell className="font-mono text-xs">{cls.no}</TableCell>
              <TableCell className="font-medium">
                {cls.name}
                {cls.seasonTag && (
                  <span className="text-xs text-muted-foreground ml-1">({cls.seasonTag})</span>
                )}
              </TableCell>
              <TableCell className="text-sm">{cls.course?.name || "-"}</TableCell>
              <TableCell className="text-xs">{cls.campus.name}</TableCell>
              <TableCell>
                <div className="space-x-1">
                  {cls.teachers.map((t) => (
                    <Badge key={t.id} variant={t.type === 1 ? "default" : "secondary"} className="text-xs">
                      {t.user.nickname}
                    </Badge>
                  ))}
                  {cls.teachers.length === 0 && <span className="text-xs text-muted-foreground">-</span>}
                </div>
              </TableCell>
              <TableCell className="text-center">{cls._count.schedules}</TableCell>
              <TableCell>
                <Badge variant={cls.status === 1 ? "default" : "secondary"}>
                  {cls.status === 1 ? "开课" : "结课"}
                </Badge>
              </TableCell>
              <TableCell className="text-right">
                <div className="flex justify-end gap-1">
                  <Button variant="ghost" size="icon" className="h-7 w-7"
                    onClick={() => router.push(`/classes/${cls.id}`)}>
                    <Eye className="h-3.5 w-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7"
                    onClick={() => onEdit(cls)}>
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive"
                    onClick={() => onDelete(cls)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
