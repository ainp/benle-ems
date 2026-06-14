"use client";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";
import type { ReportTableProps } from "./types";

/**
 * 报表专用通用数据表（区别于 src/components/data-table，后者承担列表页 CRUD）。
 * 强调：表头紧凑、数值列右对齐、emptyText 必给。导出钩子由父级配 <ExportMenu/>。
 */
export function ReportDataTable<T extends object>({
  rows,
  columns,
  loading,
  emptyText = "暂无数据",
  emptyIcon,
}: ReportTableProps<T>) {
  return (
    <div className={cn("rounded-lg border overflow-y-auto", loading && "animate-pulse opacity-50")} style={{ maxHeight: "calc(100vh - 300px)" }}>
      <Table>
        <TableHeader>
          <TableRow>
            {columns.map((c) => (
              <TableHead key={c.key} className={c.className}>
                {c.label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={columns.length} className="p-0">
                <EmptyState size="sm" icon={emptyIcon} title={emptyText} />
              </TableCell>
            </TableRow>
          ) : (
            rows.map((row, i) => (
              <TableRow key={i}>
                {columns.map((c) => (
                  <TableCell key={c.key} className={c.className}>
                    {c.render ? c.render(row) : String(row[c.key] ?? "")}
                  </TableCell>
                ))}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}
