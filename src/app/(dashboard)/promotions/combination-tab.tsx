"use client";

// 组合优惠标签页组件

import { Button } from "@/components/ui/button";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Combination, combinationStatusMap } from "./types";

interface CombinationTabProps {
  combinations: Combination[];
  loading: boolean;
  total: number;
  page: number;
  onPageChange: (page: number) => void;
}

export function CombinationTab({ combinations, loading, total, page, onPageChange }: CombinationTabProps) {
  if (loading) {
    return <p className="text-center text-muted-foreground py-8">加载中...</p>;
  }

  if (combinations.length === 0) {
    return <p className="text-center text-muted-foreground py-16">暂无组合优惠</p>;
  }

  return (
    <>
      <div className="rounded-md border overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>名称</TableHead>
              <TableHead>状态</TableHead>
              <TableHead>可叠加</TableHead>
              <TableHead>SKU 数量</TableHead>
              <TableHead>有效期</TableHead>
              <TableHead>创建时间</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {combinations.map((c) => (
              <TableRow key={c.id}>
                <TableCell className="font-medium">{c.name}</TableCell>
                <TableCell>{combinationStatusMap[c.status] ?? c.status}</TableCell>
                <TableCell>{c.allowParallel ? "是" : "否"}</TableCell>
                <TableCell>{c.skus?.length ?? 0}</TableCell>
                <TableCell>
                  {c.startTime && c.endTime
                    ? `${new Date(c.startTime).toLocaleDateString()} ~ ${new Date(c.endTime).toLocaleDateString()}`
                    : "长期"}
                </TableCell>
                <TableCell>{new Date(c.createdAt).toLocaleDateString()}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {total > 20 && (
        <div className="flex justify-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onPageChange(page - 1)}>上一页</Button>
          <span className="text-sm text-muted-foreground leading-8">{page} / {Math.ceil(total / 20)}</span>
          <Button variant="outline" size="sm" disabled={page >= Math.ceil(total / 20)} onClick={() => onPageChange(page + 1)}>下一页</Button>
        </div>
      )}
    </>
  );
}
