"use client";

import { type ColumnDef } from "@tanstack/react-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Eye, Pencil, Trash2 } from "lucide-react";
import { format } from "date-fns";

export interface StudentRow {
  id: string;
  name: string;
  nickname: string | null;
  mobile: string | null;
  gender: number | null;
  birthday: string | null;
  createdAt: string;
  campus: { id: string; name: string };
  lead: {
    id: string;
    followUpProgress: number;
    salesUser: { id: string; nickname: string } | null;
  } | null;
  periodRemains: number;
  _count: { classHours: number; orders: number; attendances: number };
}

export function getStudentColumns(actions: {
  onView: (s: StudentRow) => void;
  onEdit: (s: StudentRow) => void;
  onDelete: (s: StudentRow) => void;
  /** 课程顾问列表头文案 */
  salesRoleName?: string;
}): ColumnDef<StudentRow>[] {
  return [
    {
      accessorKey: "name",
      header: "姓名",
    },
    {
      accessorKey: "mobile",
      header: "手机号",
      cell: ({ row }) => row.original.mobile || "-",
    },
    {
      accessorKey: "gender",
      header: "性别",
      cell: ({ row }) =>
        row.original.gender === 1 ? "男" : row.original.gender === 2 ? "女" : "-",
    },
    {
      id: "salesUser",
      header: actions.salesRoleName ?? "课程顾问",
      cell: ({ row }) => row.original.lead?.salesUser?.nickname || "-",
    },
    {
      id: "classHours",
      header: "课时余额",
      cell: ({ row }) => {
        const r = row.original.periodRemains;
        return (
          <Badge variant={r > 0 ? "default" : "secondary"}>{r} 节</Badge>
        );
      },
    },
    {
      id: "orders",
      header: "订单数",
      cell: ({ row }) => row.original._count.orders,
    },
    {
      id: "attendances",
      header: "考勤数",
      cell: ({ row }) => row.original._count.attendances,
    },
    {
      accessorKey: "createdAt",
      header: "创建时间",
      cell: ({ row }) => format(new Date(row.original.createdAt), "yyyy-MM-dd"),
    },
    {
      id: "actions",
      header: "操作",
      cell: ({ row }) => (
        <div className="flex items-center gap-1">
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
