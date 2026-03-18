"use client";

import { Button } from "@/components/ui/button";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Trash2 } from "lucide-react";
import type { ClassroomRow } from "./types";

// 教室列表表格组件的属性
interface ClassroomTableProps {
  classrooms: ClassroomRow[];
  loading: boolean;
  onDelete: (room: ClassroomRow) => void;
}

export function ClassroomTable({ classrooms, loading, onDelete }: ClassroomTableProps) {
  if (loading) {
    return <p className="text-center text-muted-foreground py-8">加载中...</p>;
  }

  if (classrooms.length === 0) {
    return <p className="text-center text-muted-foreground py-8">暂无教室</p>;
  }

  return (
    <div className="rounded-md border overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>教室名称</TableHead>
            <TableHead>校区</TableHead>
            <TableHead className="text-center">容量</TableHead>
            <TableHead className="text-center">排课数</TableHead>
            <TableHead className="text-right">操作</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {classrooms.map((room) => (
            <TableRow key={room.id}>
              <TableCell className="font-medium">{room.name}</TableCell>
              <TableCell className="text-xs">{room.campus.name}</TableCell>
              <TableCell className="text-center">{room.maxStudent}</TableCell>
              <TableCell className="text-center">{room._count.schedules}</TableCell>
              <TableCell className="text-right">
                <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive"
                  onClick={() => onDelete(room)}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
