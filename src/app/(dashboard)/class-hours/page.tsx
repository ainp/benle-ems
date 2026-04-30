"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Search, Clock, Plus, History } from "lucide-react";
import { usePaginatedFetch, useMutation } from "@/hooks/use-fetch";
import { useCampusStore } from "@/hooks/use-campus";
import { formatMoney } from "@/lib/money";
import { toast } from "sonner";
import type { ClassHourRow, LedgerEntry } from "./types";
import { LedgerDialog } from "./ledger-dialog";
import { AdjustDialog } from "./adjust-dialog";
import { usePageStateStore, getPageState } from "@/hooks/use-page-state";

const PAGE_KEY = "/class-hours";

export default function ClassHoursPage() {
  const { data: classHours, total, loading, fetchData } = usePaginatedFetch<ClassHourRow>();
  const { mutate } = useMutation();
  const [page, setPage] = useState(() => getPageState(PAGE_KEY, "page", 1));
  const [keyword, setKeyword] = useState(() => getPageState(PAGE_KEY, "keyword", ""));
  const { campusId } = useCampusStore();

  const chStateRef = useRef({ page, keyword });
  chStateRef.current = { page, keyword };
  useEffect(() => {
    return () => { usePageStateStore.getState().save(PAGE_KEY, chStateRef.current); };
  }, []);

  const [adjustDialogOpen, setAdjustDialogOpen] = useState(false);
  const [adjustTarget, setAdjustTarget] = useState<ClassHourRow | null>(null);
  const [adjustType, setAdjustType] = useState<string>("ADD");
  const [adjustPeriod, setAdjustPeriod] = useState("");
  const [adjustRemark, setAdjustRemark] = useState("");
  const [ledgerDialogOpen, setLedgerDialogOpen] = useState(false);
  const [ledgerTarget, setLedgerTarget] = useState<ClassHourRow | null>(null);
  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntry[]>([]);
  const [ledgerLoading, setLedgerLoading] = useState(false);

  const loadClassHours = useCallback(() => {
    if (!campusId) return;
    const params = new URLSearchParams({ page: String(page), pageSize: "20", campusId });
    if (keyword) params.set("studentId", keyword);
    fetchData(`/api/class-hours?${params}`);
  }, [campusId, page, keyword, fetchData]);

  useEffect(() => { loadClassHours(); }, [loadClassHours]);

  async function openLedger(ch: ClassHourRow) {
    setLedgerTarget(ch); setLedgerDialogOpen(true); setLedgerLoading(true);
    try {
      const res = await fetch(`/api/class-hours/${ch.id}/ledger?pageSize=50`);
      const json = await res.json();
      if (json.success) setLedgerEntries(json.data);
    } finally { setLedgerLoading(false); }
  }

  function openAdjust(ch: ClassHourRow) {
    setAdjustTarget(ch); setAdjustType("ADD"); setAdjustPeriod(""); setAdjustRemark(""); setAdjustDialogOpen(true);
  }

  async function handleSubmitAdjust() {
    if (!adjustTarget || !adjustPeriod) { toast.error("请填写调整课时数"); return; }
    const result = await mutate("/api/class-hour-adjusts", "POST", {
      studentId: adjustTarget.student.id, classHourId: adjustTarget.id,
      campusId: adjustTarget.campus.id, adjustType, operatePeriod: Number(adjustPeriod),
      remark: adjustRemark || undefined,
    });
    if (result) { toast.success("调整申请已提交，等待审核"); setAdjustDialogOpen(false); }
    else toast.error("提交失败");
  }

  const totalPages = Math.ceil(total / 20);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">课时管理</h1>
        <p className="mt-1 text-sm text-muted-foreground">课时余额、调整和变更日志</p>
      </div>
      <div className="flex items-center gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input placeholder="按学生 ID 筛选..." value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && loadClassHours()}
            className="pl-9" />
        </div>
      </div>

      {loading && classHours.length === 0 ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : !loading && classHours.length === 0 ? (
        <div className="text-center py-16">
          <Clock className="mx-auto h-12 w-12 text-muted-foreground/50" />
          <p className="mt-4 text-muted-foreground">暂无课时记录</p>
        </div>
      ) : (
        <div className="rounded-md border overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>学生</TableHead>
                <TableHead>课程</TableHead>
                <TableHead>校区</TableHead>
                <TableHead className="text-center">剩余/总课时</TableHead>
                <TableHead className="text-right">剩余/总学费</TableHead>
                <TableHead className="text-right">单价</TableHead>
                <TableHead>状态</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {classHours.map((ch) => (
                <TableRow key={ch.id} className={ch.deprecated ? "opacity-50" : ""}>
                  <TableCell className="font-medium">{ch.student.name}</TableCell>
                  <TableCell>
                    <div>
                      <span className="text-sm">{ch.course?.name || "-"}</span>
                      {ch.seasonTag && (
                        <span className="text-xs text-muted-foreground ml-1">({ch.seasonTag})</span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-xs">{ch.campus.name}</TableCell>
                  <TableCell className="text-center">
                    <span className="font-medium">{ch.periodRemains}</span>
                    <span className="text-muted-foreground"> / {ch.period}</span>
                  </TableCell>
                  <TableCell className="text-right">
                    <span className="font-medium">{formatMoney(ch.tuitionRemains)}</span>
                    <span className="text-muted-foreground text-xs"> / {formatMoney(ch.tuition)}</span>
                  </TableCell>
                  <TableCell className="text-right">{formatMoney(ch.unitPrice)}</TableCell>
                  <TableCell>
                    {ch.deprecated ? (
                      <Badge variant="destructive">已废弃</Badge>
                    ) : ch.periodRemains === 0 ? (
                      <Badge variant="secondary">已耗尽</Badge>
                    ) : (
                      <Badge variant="default">正常</Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="sm" className="h-7 text-xs"
                        onClick={() => openLedger(ch)}>
                        <History className="mr-1 h-3 w-3" />日志
                      </Button>
                      {!ch.deprecated && ch.periodRemains > 0 && (
                        <Button variant="ghost" size="sm" className="h-7 text-xs"
                          onClick={() => openAdjust(ch)}>
                          <Plus className="mr-1 h-3 w-3" />调整
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {total > 0 && (
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">共 {total} 条课时记录</p>
          {totalPages > 1 && (
            <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={page <= 1}
                onClick={() => setPage((p) => p - 1)}>上一页</Button>
              <span className="flex items-center text-sm text-muted-foreground">{page} / {totalPages}</span>
              <Button variant="outline" size="sm" disabled={page >= totalPages}
                onClick={() => setPage((p) => p + 1)}>下一页</Button>
            </div>
          )}
        </div>
      )}

      <LedgerDialog
        open={ledgerDialogOpen}
        onOpenChange={setLedgerDialogOpen}
        target={ledgerTarget}
        entries={ledgerEntries}
        loading={ledgerLoading}
      />

      <AdjustDialog
        open={adjustDialogOpen}
        onOpenChange={setAdjustDialogOpen}
        target={adjustTarget}
        adjustType={adjustType}
        onAdjustTypeChange={setAdjustType}
        adjustPeriod={adjustPeriod}
        onAdjustPeriodChange={setAdjustPeriod}
        adjustRemark={adjustRemark}
        onAdjustRemarkChange={setAdjustRemark}
        onSubmit={handleSubmitAdjust}
      />
    </div>
  );
}
