"use client";
import { ArrowLeftRight } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";

import { useEffect, useState, useCallback } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { usePaginatedFetch } from "@/hooks/use-fetch";
import { format } from "date-fns";

type TransferRow = {
  id: string;
  mode: string;
  action: "reassign" | "offboard";
  details: Record<string, { toUserId: string; count: number }>;
  totalAffected: number;
  createdAt: string;
  fromUser: { id: string; nickname: string; username: string; status: number };
  operator: { id: string; nickname: string };
};

const MODE_LABEL: Record<string, string> = {
  single: "全部转一人",
  per_type: "按业务分指定",
  disable_only: "无业务直接停用",
};

const DEP_LABEL: Record<string, string> = {
  leads: "线索",
  orders: "订单",
  schedules: "排课",
  classes: "班级",
  approvals: "订单审批",
  modifies: "信息修改",
  adjusts: "课时调整",
  refunds: "退款",
  codes: "应急码",
  policies: "优惠政策",
};

export function TransfersTab() {
  const { data, total, loading, fetchData } = usePaginatedFetch<TransferRow>();
  const [page, setPage] = useState(1);
  const [actionFilter, setActionFilter] = useState<"" | "reassign" | "offboard">("");

  const load = useCallback(() => {
    const sp = new URLSearchParams({ page: String(page), pageSize: "20" });
    if (actionFilter) sp.set("action", actionFilter);
    fetchData(`/api/user-transfers?${sp.toString()}`);
  }, [page, actionFilter, fetchData]);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="h-full flex flex-col gap-4">
      <div className="shrink-0 flex items-center gap-3">
        <p className="text-sm text-muted-foreground">共 {total} 条转岗 / 离职记录</p>
        <select
          value={actionFilter}
          onChange={(e) => { setActionFilter(e.target.value as "" | "reassign" | "offboard"); setPage(1); }}
          className="text-xs border rounded px-2 py-1 bg-background"
        >
          <option value="">全部类型</option>
          <option value="reassign">转岗</option>
          <option value="offboard">离职</option>
        </select>
      </div>
      {loading ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : (
        <div className="rounded-lg border flex-1 min-h-0 overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>时间</TableHead>
                <TableHead>类型</TableHead>
                <TableHead>当事人</TableHead>
                <TableHead>操作人</TableHead>
                <TableHead>模式</TableHead>
                <TableHead>转移条数</TableHead>
                <TableHead>明细</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.length === 0 ? (
                <TableRow><TableCell colSpan={7} className="p-0"><EmptyState size="sm" icon={ArrowLeftRight} title="暂无记录" /></TableCell></TableRow>
              ) : data.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="text-xs whitespace-nowrap">
                    {format(new Date(row.createdAt), "yyyy-MM-dd HH:mm")}
                  </TableCell>
                  <TableCell>
                    <Badge variant={row.action === "offboard" ? "destructive" : "default"}>
                      {row.action === "offboard" ? "离职" : "转岗"}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="text-sm">{row.fromUser.nickname}</div>
                    <div className="text-xs text-muted-foreground font-mono">{row.fromUser.username}</div>
                  </TableCell>
                  <TableCell>{row.operator.nickname}</TableCell>
                  <TableCell><span className="text-xs">{MODE_LABEL[row.mode] ?? row.mode}</span></TableCell>
                  <TableCell className="text-right">{row.totalAffected}</TableCell>
                  <TableCell>
                    <div className="flex flex-col gap-0.5 text-xs">
                      {Object.entries(row.details).map(([k, v]) => (
                        <span key={k} className="text-muted-foreground">
                          {DEP_LABEL[k] ?? k}：<strong className="text-foreground">{v.count}</strong> 条
                        </span>
                      ))}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {total > 20 && (
        <div className="shrink-0 flex justify-center gap-2">
          <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>上一页</Button>
          <span className="text-sm text-muted-foreground leading-8">{page} / {Math.ceil(total / 20)}</span>
          <Button variant="outline" size="sm" disabled={page >= Math.ceil(total / 20)} onClick={() => setPage((p) => p + 1)}>下一页</Button>
        </div>
      )}
    </div>
  );
}
