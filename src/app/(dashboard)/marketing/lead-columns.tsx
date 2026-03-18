"use client";

import { type ColumnDef } from "@tanstack/react-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { MoreHorizontal, Eye, Pencil, Trash2 } from "lucide-react";
import { format } from "date-fns";

export interface LeadRow {
  id: string;
  followUpProgress: number;
  intention: number;
  channel: string | null;
  channelDetail: string | null;
  achievementStatus: string | null;
  createdAt: string;
  student: {
    id: string;
    name: string;
    mobile: string | null;
    gender: number | null;
  };
  campus: { id: string; name: string };
  salesUser: { id: string; nickname: string } | null;
}

const PROGRESS_MAP: Record<number, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  0: { label: "未跟进", variant: "outline" },
  1: { label: "首咨新增", variant: "secondary" },
  2: { label: "跟进中", variant: "default" },
  3: { label: "已约访", variant: "default" },
  4: { label: "已到访", variant: "default" },
  5: { label: "已成交", variant: "default" },
  6: { label: "无效线索", variant: "destructive" },
  7: { label: "流失", variant: "destructive" },
};

export function getLeadColumns(actions: {
  onView: (lead: LeadRow) => void;
  onEdit: (lead: LeadRow) => void;
  onDelete: (lead: LeadRow) => void;
}): ColumnDef<LeadRow>[] {
  return [
    {
      accessorKey: "student.name",
      header: "学生姓名",
      cell: ({ row }) => row.original.student.name,
    },
    {
      accessorKey: "student.mobile",
      header: "联系电话",
      cell: ({ row }) => row.original.student.mobile || "-",
    },
    {
      accessorKey: "followUpProgress",
      header: "跟进阶段",
      cell: ({ row }) => {
        const progress = PROGRESS_MAP[row.original.followUpProgress] || PROGRESS_MAP[0];
        return <Badge variant={progress.variant}>{progress.label}</Badge>;
      },
    },
    {
      accessorKey: "intention",
      header: "意向度",
      cell: ({ row }) => {
        const val = row.original.intention;
        if (!val) return "-";
        return "★".repeat(val) + "☆".repeat(5 - val);
      },
    },
    {
      accessorKey: "channel",
      header: "来源渠道",
      cell: ({ row }) => row.original.channel || "-",
    },
    {
      accessorKey: "salesUser",
      header: "课程顾问",
      cell: ({ row }) => row.original.salesUser?.nickname || "-",
    },
    {
      accessorKey: "createdAt",
      header: "创建时间",
      cell: ({ row }) => format(new Date(row.original.createdAt), "yyyy-MM-dd HH:mm"),
    },
    {
      id: "actions",
      header: "操作",
      cell: ({ row }) => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="h-8 w-8">
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => actions.onView(row.original)}>
              <Eye className="mr-2 h-4 w-4" />
              查看详情
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => actions.onEdit(row.original)}>
              <Pencil className="mr-2 h-4 w-4" />
              编辑
            </DropdownMenuItem>
            <DropdownMenuItem
              className="text-destructive"
              onClick={() => actions.onDelete(row.original)}
            >
              <Trash2 className="mr-2 h-4 w-4" />
              删除
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ),
    },
  ];
}
