"use client";
import { Landmark } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";

import { useEffect, useState, useCallback, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { usePaginatedFetch, useMutation } from "@/hooks/use-fetch";
import { formatMoney } from "@/lib/money";
import { toast } from "sonner";
import { type SupervisePayRow, CHECK_STATUS } from "./finance-types";
import { usePageStateStore, getPageState } from "@/hooks/use-page-state";

const SUP_KEY = "/finance/supervise";

interface Props {
  campusId: string;
}

export function FinanceSuperviseTab({ campusId }: Props) {
  const { mutate } = useMutation();
  const { data: supervises, total: supTotal, loading: supLoading, fetchData: fetchSupervises } = usePaginatedFetch<SupervisePayRow>();
  const [supPage, setSupPage] = useState(() => getPageState(SUP_KEY, "supPage", 1));
  const [supStatus, setSupStatus] = useState(() => getPageState(SUP_KEY, "supStatus", "all"));

  const supStateRef = useRef({ supPage, supStatus });
  supStateRef.current = { supPage, supStatus };
  useEffect(() => {
    return () => { usePageStateStore.getState().save(SUP_KEY, supStateRef.current); };
  }, []);

  const loadSupervises = useCallback(() => {
    if (!campusId) return;
    const params = new URLSearchParams({ page: String(supPage), pageSize: "20", campusId });
    if (supStatus !== "all") params.set("checkStatus", supStatus);
    fetchSupervises(`/api/supervise-pays?${params}`);
  }, [campusId, supPage, supStatus, fetchSupervises]);

  useEffect(() => { loadSupervises(); }, [loadSupervises]);

  async function handleReviewSupervise(id: string, checkStatus: number) {
    const result = await mutate(`/api/supervise-pays/${id}/review`, "POST", { checkStatus });
    if (!result) return;
    toast.success("审核成功"); loadSupervises();
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Select value={supStatus} onValueChange={(v) => { setSupStatus(v); setSupPage(1); }}>
          <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部状态</SelectItem>
            <SelectItem value="1">待核对</SelectItem>
            <SelectItem value="2">已通过</SelectItem>
            <SelectItem value="3">异常</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {supLoading ? (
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
                            onClick={() => handleReviewSupervise(s.id, 2)}>通过</Button>
                          <Button variant="ghost" size="sm" className="h-7 text-xs text-destructive"
                            onClick={() => handleReviewSupervise(s.id, 3)}>异常</Button>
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
      {supTotal > 20 && (
        <div className="flex justify-center gap-2">
          <Button variant="outline" size="sm" disabled={supPage <= 1}
            onClick={() => setSupPage((p) => p - 1)}>上一页</Button>
          <span className="text-sm text-muted-foreground leading-8">{supPage} / {Math.ceil(supTotal / 20)}</span>
          <Button variant="outline" size="sm" disabled={supPage >= Math.ceil(supTotal / 20)}
            onClick={() => setSupPage((p) => p + 1)}>下一页</Button>
        </div>
      )}
    </div>
  );
}
