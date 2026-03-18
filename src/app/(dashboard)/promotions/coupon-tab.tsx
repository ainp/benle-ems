"use client";

// 优惠券模板标签页组件

import { Button } from "@/components/ui/button";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { CouponTemplate, concessionLabel } from "./types";

interface CouponTabProps {
  templates: CouponTemplate[];
  loading: boolean;
  total: number;
  page: number;
  onPageChange: (page: number) => void;
}

export function CouponTab({ templates, loading, total, page, onPageChange }: CouponTabProps) {
  if (loading) {
    return <p className="text-center text-muted-foreground py-8">加载中...</p>;
  }

  if (templates.length === 0) {
    return <p className="text-center text-muted-foreground py-16">暂无优惠券模板</p>;
  }

  return (
    <>
      <div className="rounded-md border overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>名称</TableHead>
              <TableHead>描述</TableHead>
              <TableHead>有效期类型</TableHead>
              <TableHead>优惠方式</TableHead>
              <TableHead>创建时间</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {templates.map((t) => (
              <TableRow key={t.id}>
                <TableCell className="font-medium">{t.name}</TableCell>
                <TableCell className="max-w-48 truncate">{t.description ?? "-"}</TableCell>
                <TableCell>{t.lifespanType === 1 ? "固定日期" : "领取后N天"}</TableCell>
                <TableCell>{concessionLabel(t.concessionType, t.deductAmount, t.discount)}</TableCell>
                <TableCell>{new Date(t.createdAt).toLocaleDateString()}</TableCell>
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
