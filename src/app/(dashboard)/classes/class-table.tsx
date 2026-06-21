"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Pencil, Trash2, School, Eye, Plus } from "lucide-react";
import type { ClassRow } from "./types";
import { CLASS_STATUS } from "./types";
import { formatSeasonBadge } from "@/lib/course-mode";
import { EmptyState } from "@/components/ui/empty-state";

// 班级列表表格组件的属性
interface ClassTableProps {
  classes: ClassRow[];
  loading: boolean;
  onEdit: (cls: ClassRow) => void;
  onDelete: (cls: ClassRow) => void;
  /** 当前是否为纯教师身份（受 createdBy 行级守卫） */
  isTeacherOnly?: boolean;
  /** 当前用户 ID，教师视角下与 cls.createdBy 比对决定删除按钮可见性 */
  currentUserId?: string | null;
  /** 空状态 CTA：点击新建班级（由父页传入 openCreateClass） */
  onCreate?: () => void;
}

export function ClassTable({ classes, loading, onEdit, onDelete, isTeacherOnly, currentUserId, onCreate }: ClassTableProps) {
  const router = useRouter();

  // SWR 模式：有缓存数据时直接展示，仅首次加载显示骨架态
  if (loading && classes.length === 0) {
    return <p className="text-center text-muted-foreground py-8">加载中...</p>;
  }

  if (!loading && classes.length === 0) {
    return (
      <EmptyState
        icon={School}
        title="暂无班级"
        description="还没有创建班级，新建班级后即可排课、入班和考勤"
        action={
          onCreate && (
            <Button onClick={onCreate}>
              <Plus className="mr-2 h-4 w-4" />新增班级
            </Button>
          )
        }
      />
    );
  }

  return (
    <div className="rounded-lg border overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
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
          {classes.map((cls) => {
            const hasSeason = !!(cls.season && cls.seasonYear != null);
            return (
            <TableRow key={cls.id}>
              <TableCell className="font-mono text-xs">{cls.no}</TableCell>
              <TableCell className="font-medium">
                {cls.name}
                {cls.seasonTag && (
                  <span className="text-xs text-muted-foreground ml-1">({cls.seasonTag})</span>
                )}
              </TableCell>
              <TableCell className="text-sm">
                <div className="flex items-center gap-1.5">
                  {cls.accountType ? (
                    // 现行体系:显示品类(英文戏剧课程)+ 常规课/假期课账户徽标
                    <>
                      <span>{cls.category?.name || cls.course?.category?.name || "-"}</span>
                      <Badge variant={cls.accountType === "regular" ? "default" : "secondary"} className="text-[10px] px-1.5">
                        {cls.accountType === "regular" ? "常规课" : "假期课"}
                      </Badge>
                    </>
                  ) : (
                    // 历史:课程名 + 季节徽标
                    <>
                      <span>{cls.course?.name || "-"}</span>
                      {cls.course && hasSeason && (
                        <Badge variant="outline" className="text-[10px] px-1.5">
                          {formatSeasonBadge(cls.season, cls.seasonYear)}
                        </Badge>
                      )}
                    </>
                  )}
                </div>
              </TableCell>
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
                {(() => {
                  const st = CLASS_STATUS[cls.status] || { label: "未知", variant: "outline" as const };
                  return <Badge variant={st.variant}>{st.label}</Badge>;
                })()}
              </TableCell>
              <TableCell className="text-right">
                <div className="flex justify-end gap-1">
                  <Button variant="ghost" size="icon" className="h-7 w-7"
                    onMouseEnter={() => router.prefetch(`/classes/${cls.id}`)}
                    onClick={() => router.push(`/classes/${cls.id}`)}>
                    <Eye className="h-3.5 w-3.5" />
                  </Button>
                  <Button variant="ghost" size="icon" className="h-7 w-7"
                    onClick={() => onEdit(cls)}>
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                  {(!isTeacherOnly || cls.createdBy === currentUserId) && (
                    <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive"
                      onClick={() => onDelete(cls)}>
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </TableCell>
            </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
