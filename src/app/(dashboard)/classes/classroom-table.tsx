"use client";

import { Button } from "@/components/ui/button";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Pencil, Trash2, DoorOpen, Plus } from "lucide-react";
import type { ClassroomRow } from "./types";
import { EmptyState } from "@/components/ui/empty-state";

// 教室列表表格组件的属性
interface ClassroomTableProps {
  classrooms: ClassroomRow[];
  loading: boolean;
  onEdit: (room: ClassroomRow) => void;
  onDelete: (room: ClassroomRow) => void;
  /** 空状态 CTA：点击新建教室 */
  onCreate?: () => void;
}

export function ClassroomTable({ classrooms, loading, onEdit, onDelete, onCreate }: ClassroomTableProps) {
  // SWR 模式：有缓存数据时直接展示，仅首次加载显示骨架态
  if (loading && classrooms.length === 0) {
    return <p className="text-center text-muted-foreground py-8">加载中...</p>;
  }

  if (!loading && classrooms.length === 0) {
    return (
      <EmptyState
        icon={DoorOpen}
        title="暂无教室"
        description="先创建教室，排课时即可为班级分配上课地点"
        action={
          onCreate && (
            <Button onClick={onCreate}>
              <Plus className="mr-2 h-4 w-4" />新增教室
            </Button>
          )
        }
      />
    );
  }

  return (
    <div className="rounded-md border overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>教室名称</TableHead>
            <TableHead>校区</TableHead>
            <TableHead className="text-center">最大人数</TableHead>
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
                <div className="flex items-center justify-end gap-1">
                  <Button variant="ghost" size="icon" className="h-7 w-7" title="编辑"
                    onClick={() => onEdit(room)}>
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" title="删除"
                    onClick={() => onDelete(room)}>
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
