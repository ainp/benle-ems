"use client";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { CompareTableProps } from "./types";

/**
 * 校区横向对比表：行 = 校区，列 = KPI；支持每列自定义格式化函数。
 * 用于"校区对比矩阵"（高管视角）。
 */
export function CompareTable({ rows, columns, loading }: CompareTableProps) {
  return (
    <div className={cn("rounded-lg border overflow-y-auto", loading && "animate-pulse opacity-50")} style={{ maxHeight: "calc(100vh - 300px)" }}>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="w-40">校区</TableHead>
            {columns.map((c) => (
              <TableHead key={c.key} className="text-right">
                {c.label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={columns.length + 1} className="text-center text-muted-foreground py-6">
                暂无数据
              </TableCell>
            </TableRow>
          ) : (
            rows.map((row) => (
              <TableRow key={row.name}>
                <TableCell className="font-medium">{row.name}</TableCell>
                {columns.map((c) => {
                  const v = row.metrics[c.key] ?? 0;
                  return (
                    <TableCell key={c.key} className="text-right tabular-nums">
                      {c.fmt ? c.fmt(v) : v.toLocaleString()}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>
    </div>
  );
}
