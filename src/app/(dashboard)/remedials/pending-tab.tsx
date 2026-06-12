"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Search, CalendarClock, CalendarPlus } from "lucide-react";
import { usePaginatedFetch } from "@/hooks/use-fetch";
import { PENDING_REMEDIAL_DEFAULT_RECENT_DAYS } from "@/schemas/class";
import { BatchRemedialDialog, type PendingItem } from "./batch-remedial-dialog";
import { PendingArrangeDialog } from "./pending-arrange-dialog";

interface PendingRow {
  id: string;
  studentId: string;
  student: { id: string; name: string; mobile: string | null };
  status: number; // 3=请假 4=缺课
  schedule: {
    id: string;
    scheduleDate: string;
    startTime: string;
    endTime: string;
    deduct: number;
    class: { id: string; name: string; courseId: string };
  };
  remainPeriods: number;
  origDeduct: number;   // 原始排课 deduct
  sumRemedied: number;  // 已补课时数
}

interface Props {
  campusId: string;
  onChanged?: () => void;
  onSwitchToScheduled?: (statusFilter?: string) => void;
}

export function PendingTab({ campusId, onChanged, onSwitchToScheduled }: Props) {
  const { data: rows, total, loading, fetchData } = usePaginatedFetch<PendingRow>();
  const [page, setPage] = useState(1);
  const [keyword, setKeyword] = useState("");
  const [recentDays, setRecentDays] = useState(String(PENDING_REMEDIAL_DEFAULT_RECENT_DAYS));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  // 已安排但待上课的数量（用于空状态提示）
  const [pendingClassCount, setPendingClassCount] = useState(0);

  const [batchOpen, setBatchOpen] = useState(false);
  const [arrangeOpen, setArrangeOpen] = useState(false);
  const [arrangeRow, setArrangeRow] = useState<PendingRow | null>(null);

  const load = useCallback(() => {
    if (!campusId) return;
    const params = new URLSearchParams({ page: String(page), pageSize: "20", campusId });
    if (keyword) params.set("keyword", keyword);
    if (recentDays !== "all") params.set("recentDays", recentDays);
    fetchData(`/api/remedials/pending?${params}`);
  }, [campusId, page, keyword, recentDays, fetchData]);

  // 查询"已安排待上课"数量
  const loadPendingClassCount = useCallback(async () => {
    if (!campusId) return;
    try {
      const res = await fetch(`/api/remedials?campusId=${campusId}&status=0&pageSize=1`);
      const j = await res.json();
      setPendingClassCount(j.meta?.total ?? 0);
    } catch { /* ignore */ }
  }, [campusId]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { loadPendingClassCount(); }, [loadPendingClassCount]);
  // 筛选变化清空选择
  useEffect(() => { setSelected(new Set()); }, [page, keyword, recentDays, campusId]);

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    if (selected.size === rows.length) setSelected(new Set());
    else setSelected(new Set(rows.map((r) => r.id)));
  }

  const selectedItems: PendingItem[] = rows
    .filter((r) => selected.has(r.id))
    .map((r) => ({
      id: r.id,
      studentId: r.studentId,
      studentName: r.student.name,
      classId: r.schedule.class.id,
      className: r.schedule.class.name,
      remainPeriods: r.remainPeriods,
    }));

  function openRowArrange(r: PendingRow) {
    setArrangeRow(r);
    setArrangeOpen(true);
  }

  function handleSuccess() {
    setSelected(new Set());
    load();
    onChanged?.();
  }

  const totalPages = Math.ceil(total / 20);
  const allChecked = rows.length > 0 && selected.size === rows.length;

  return (
    <div className="space-y-3">
      {/* 筛选栏 */}
      <div className="flex items-center gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input placeholder="搜索学生姓名..." value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { setPage(1); load(); } }}
            className="pl-9" />
        </div>
        <Select value={recentDays} onValueChange={(v) => { setRecentDays(v); setPage(1); }}>
          <SelectTrigger className="w-[140px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="7">最近 7 天</SelectItem>
            <SelectItem value="30">最近 30 天</SelectItem>
            <SelectItem value="90">最近 90 天</SelectItem>
            <SelectItem value="all">全部</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* 批量操作栏 */}
      {selected.size > 0 && (
        <div className="flex items-center justify-between rounded-md border bg-muted/30 px-3 py-2">
          <span className="text-sm">已选 <strong>{selected.size}</strong> 项</span>
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>清空</Button>
            <Button size="sm" onClick={() => setBatchOpen(true)}>
              <CalendarPlus className="mr-1 h-3.5 w-3.5" />
              批量安排到插班排课
            </Button>
          </div>
        </div>
      )}

      {loading && rows.length === 0 ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : !loading && rows.length === 0 ? (
        <div className="text-center py-16">
          <CalendarClock className="mx-auto h-12 w-12 text-muted-foreground/50" />
          <p className="mt-4 text-muted-foreground">暂无待安排补课</p>
          {pendingClassCount > 0 && (
            <div className="mt-3 space-y-2">
              <p className="text-sm text-muted-foreground">
                所有缺课记录已安排补课，当前有 <strong className="text-foreground">{pendingClassCount}</strong> 条待上课
              </p>
              {onSwitchToScheduled && (
                <Button variant="outline" size="sm" onClick={() => onSwitchToScheduled("0")}>
                  查看已安排待上课 →
                </Button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-md border overflow-y-auto" style={{ maxHeight: "calc(100vh - 360px)" }}>
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-background">
              <TableRow>
                <TableHead className="w-10">
                  <Checkbox checked={allChecked} onCheckedChange={toggleAll} />
                </TableHead>
                <TableHead>学生</TableHead>
                <TableHead>班级</TableHead>
                <TableHead>缺课日期</TableHead>
                <TableHead>类型</TableHead>
                <TableHead>补课进度</TableHead>
                <TableHead>剩余课时</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const absenceDate = `${new Date(r.schedule.scheduleDate).toLocaleDateString("zh-CN", { timeZone: "UTC" })} ${r.schedule.startTime}-${r.schedule.endTime}`;
                const needDeduct = r.origDeduct - r.sumRemedied;
                const insufficient = r.remainPeriods < needDeduct;
                return (
                  <TableRow key={r.id} data-state={selected.has(r.id) ? "selected" : undefined}>
                    <TableCell>
                      <Checkbox checked={selected.has(r.id)} onCheckedChange={() => toggle(r.id)} />
                    </TableCell>
                    <TableCell className="font-medium">{r.student.name}</TableCell>
                    <TableCell className="text-sm">{r.schedule.class.name}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{absenceDate}</TableCell>
                    <TableCell>
                      <Badge variant={r.status === 3 ? "secondary" : "destructive"} className="text-xs">
                        {r.status === 3 ? "请假" : "缺课"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs">
                      {r.sumRemedied > 0
                        ? <span className="text-amber-600">已补 {r.sumRemedied}/{r.origDeduct} 课时</span>
                        : <span>待补 {r.origDeduct} 课时</span>}
                    </TableCell>
                    <TableCell className={insufficient ? "text-destructive text-xs" : "text-xs"}>
                      {r.remainPeriods}
                      {insufficient && <span className="ml-1">（不足）</span>}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button variant="outline" size="sm" className="h-7" onClick={() => openRowArrange(r)}>
                        安排
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      {/* 分页 */}
      {total > 0 && (
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted-foreground">共 {total} 条待安排</p>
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

      <BatchRemedialDialog
        open={batchOpen}
        onOpenChange={setBatchOpen}
        campusId={campusId}
        items={selectedItems}
        onSuccess={handleSuccess}
      />

      <PendingArrangeDialog
        open={arrangeOpen}
        onOpenChange={setArrangeOpen}
        campusId={campusId}
        row={arrangeRow}
        onSuccess={handleSuccess}
      />
    </div>
  );
}
