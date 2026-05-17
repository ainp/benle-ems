"use client";

import { type ColumnDef } from "@tanstack/react-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Eye, Pencil, Trash2, MessageSquarePlus } from "lucide-react";
import { format } from "date-fns";
import { DepartedUserCell } from "@/components/departed-user-cell";
import { getChannelLabel } from "./lead-form-fields";
import { SLA_FIRST_TOUCH_HOURS, SLA_FOLLOW_UP_DAYS } from "@/lib/lead-sla";

export interface LeadRow {
  id: string;
  followUpProgress: number;
  intention: number;
  channel: string | null;
  channelDetail: string | null;
  achievementStatus: string | null;
  createdAt: string;
  firstTouchedAt: string | null;
  lastFollowUpAt: string | null;
  student: {
    id: string;
    name: string;
    mobile: string | null;
    gender: number | null;
  };
  campus: { id: string; name: string };
  salesUser: {
    id: string;
    nickname: string;
    status?: number;
    deletedAt?: string | null;
    successor?: { id: string; nickname: string } | null;
  } | null;
}

function describeFollowUpAge(lead: LeadRow): { label: string; overdue: boolean } | null {
  if ([5, 6, 7].includes(lead.followUpProgress)) return null;

  if (!lead.firstTouchedAt) {
    const hours = (Date.now() - new Date(lead.createdAt).getTime()) / (60 * 60 * 1000);
    if (hours < 1) return { label: "刚创建", overdue: false };
    if (hours < 24) return { label: `未首触 ${Math.floor(hours)}h`, overdue: hours >= SLA_FIRST_TOUCH_HOURS };
    return { label: `未首触 ${Math.floor(hours / 24)}天`, overdue: true };
  }

  if (lead.lastFollowUpAt) {
    const days = (Date.now() - new Date(lead.lastFollowUpAt).getTime()) / (24 * 60 * 60 * 1000);
    if (days < 1) return { label: "今天跟进", overdue: false };
    return { label: `已 ${Math.floor(days)} 天`, overdue: days >= SLA_FOLLOW_UP_DAYS };
  }

  return null;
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
  onAddFollowUp?: (lead: LeadRow) => void;
  /** 课程顾问列表头文案（默认 "课程顾问"，由调用方注入 useRoleName("sales") 后传入） */
  salesRoleName?: string;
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
      cell: ({ row }) => getChannelLabel(row.original.channel),
    },
    {
      id: "salesUser",
      accessorFn: (row) => row.salesUser?.nickname ?? "",
      header: actions.salesRoleName ?? "课程顾问",
      cell: ({ row }) => <DepartedUserCell user={row.original.salesUser} />,
    },
    {
      id: "followUpAge",
      header: "跟进状态",
      cell: ({ row }) => {
        const age = describeFollowUpAge(row.original);
        if (!age) return <span className="text-muted-foreground">-</span>;
        return (
          <Badge variant={age.overdue ? "destructive" : "outline"} className="font-normal">
            {age.label}
          </Badge>
        );
      },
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
        <div className="flex items-center gap-1">
          {actions.onAddFollowUp && (
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-primary"
              title="快速记录跟进"
              onClick={() => actions.onAddFollowUp?.(row.original)}
            >
              <MessageSquarePlus className="h-4 w-4" />
            </Button>
          )}
          <Button variant="ghost" size="icon" className="h-8 w-8" title="查看详情" onClick={() => actions.onView(row.original)}>
            <Eye className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" className="h-8 w-8" title="编辑" onClick={() => actions.onEdit(row.original)}>
            <Pencil className="h-4 w-4" />
          </Button>
          <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive" title="删除" onClick={() => actions.onDelete(row.original)}>
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ),
    },
  ];
}
