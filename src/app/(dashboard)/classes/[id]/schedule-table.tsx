"use client";

// 排课列表表格组件

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Calendar, XCircle } from "lucide-react";
import { DepartedUserCell } from "@/components/departed-user-cell";
import { ScheduleRow, SCHEDULE_STATUS } from "./types";

interface ScheduleTableProps {
  schedules: ScheduleRow[];
  schedulePage: number;
  scheduleTotalPages: number;
  onCancelSchedule: (scheduleId: string) => void;
  onPageChange: (page: number) => void;
}

export function ScheduleTable({
  schedules,
  schedulePage,
  scheduleTotalPages,
  onCancelSchedule,
  onPageChange,
}: ScheduleTableProps) {
  if (schedules.length === 0) {
    return (
      <div className="text-center py-8">
        <Calendar className="mx-auto h-10 w-10 text-muted-foreground/50" />
        <p className="mt-2 text-muted-foreground">暂无排课记录</p>
      </div>
    );
  }

  return (
    <>
      <div className="rounded-md border overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>日期</TableHead>
              <TableHead>时间</TableHead>
              <TableHead>主讲</TableHead>
              <TableHead>教室</TableHead>
              <TableHead className="text-center">考勤</TableHead>
              <TableHead>状态</TableHead>
              <TableHead className="text-right">操作</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {schedules.map((s) => {
              const st = SCHEDULE_STATUS[s.status] || { label: "未知", variant: "outline" as const };
              return (
                <TableRow key={s.id}>
                  <TableCell>{new Date(s.scheduleDate).toLocaleDateString("zh-CN", { timeZone: "UTC" })}</TableCell>
                  <TableCell>{s.startTime} - {s.endTime}</TableCell>
                  <TableCell><DepartedUserCell user={s.teacher} /></TableCell>
                  <TableCell>{s.classroom?.name || "-"}</TableCell>
                  <TableCell className="text-center">{s._count.attendances}人</TableCell>
                  <TableCell><Badge variant={st.variant}>{st.label}</Badge></TableCell>
                  <TableCell className="text-right">
                    {s.status === 0 && (
                      <Button variant="ghost" size="sm" className="h-7 text-xs text-destructive"
                        onClick={() => onCancelSchedule(s.id)}>
                        <XCircle className="mr-1 h-3 w-3" />取消
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      {scheduleTotalPages > 1 && (
        <div className="flex justify-center gap-2">
          <Button variant="outline" size="sm" disabled={schedulePage <= 1}
            onClick={() => onPageChange(schedulePage - 1)}>上一页</Button>
          <span className="flex items-center text-sm text-muted-foreground">{schedulePage} / {scheduleTotalPages}</span>
          <Button variant="outline" size="sm" disabled={schedulePage >= scheduleTotalPages}
            onClick={() => onPageChange(schedulePage + 1)}>下一页</Button>
        </div>
      )}
    </>
  );
}
