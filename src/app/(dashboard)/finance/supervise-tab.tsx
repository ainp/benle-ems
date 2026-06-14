"use client";
import { Landmark } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";

// 监管核对标签页组件

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { formatMoney } from "@/lib/money";
import { SupervisePayRow, CHECK_STATUS } from "./types";

interface SuperviseTabProps {
  supervises: SupervisePayRow[];
  loading: boolean;
  total: number;
  page: number;
  status: string;
  onPageChange: (page: number) => void;
  onStatusChange: (status: string) => void;
  onReview: (id: string, checkStatus: number) => void;
}

export function SuperviseTab({
  supervises,
  loading,
  total,
  page,
  status,
  onPageChange,
  onStatusChange,
  onReview,
}: SuperviseTabProps) {
  return (
    <>
      {/* 筛选栏 */}
      <div className="flex items-center gap-3">
        <Select value={status} onValueChange={(v) => { onStatusChange(v); }}>
          <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部状态</SelectItem>
            <SelectItem value="1">待核对</SelectItem>
            <SelectItem value="2">已通过</SelectItem>
            <SelectItem value="3">异常</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* 数据表格 */}
      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : supervises.length === 0 ? (
        <EmptyState size="sm" icon={Landmark} title="暂无监管支付记录" />
      ) : (
        <div className="rounded-lg border overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>订单号</TableHead>
                <TableHead>学生</TableHead>
                <TableHead>平台</TableHead>
                <TableHead className="text-right">金额</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>销售</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {supervises.map((s) => {
                const st = CHECK_STATUS[s.checkStatus] || { label: "未知", variant: "outline" as const };
                return (
                  <TableRow key={s.id}>
                    <TableCell className="font-mono text-xs">{s.orderNo}</TableCell>
                    <TableCell>{s.order.student.name}</TableCell>
                    <TableCell className="text-xs">{s.platformName || "-"}</TableCell>
                    <TableCell className="text-right font-medium">{formatMoney(s.payPrice)}</TableCell>
                    <TableCell><Badge variant={st.variant}>{st.label}</Badge></TableCell>
                    <TableCell className="text-xs">{s.sellerName || "-"}</TableCell>
                    <TableCell className="text-right">
                      {s.checkStatus === 1 && (
                        <div className="flex justify-end gap-1">
                          <Button variant="ghost" size="sm" className="h-7 text-xs text-green-600"
                            onClick={() => onReview(s.id, 2)}>通过</Button>
                          <Button variant="ghost" size="sm" className="h-7 text-xs text-destructive"
                            onClick={() => onReview(s.id, 3)}>异常</Button>
                        </div>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {/* 分页 */}
      {total > 20 && (
        <div className="flex justify-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}>上一页</Button>
          <span className="text-sm text-muted-foreground leading-8">{page} / {Math.ceil(total / 20)}</span>
          <Button variant="outline" size="sm" disabled={page >= Math.ceil(total / 20)}
            onClick={() => onPageChange(page + 1)}>下一页</Button>
        </div>
      )}
    </>
  );
}
