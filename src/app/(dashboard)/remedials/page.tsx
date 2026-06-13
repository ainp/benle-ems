"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { Search, CalendarClock, Pencil, CheckCircle, XCircle } from "lucide-react";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { usePaginatedFetch, useMutation } from "@/hooks/use-fetch";
import { useCampusStore } from "@/hooks/use-campus";
import { toast } from "sonner";
import { usePageStateStore, getPageState } from "@/hooks/use-page-state";
import { PENDING_REMEDIAL_DEFAULT_RECENT_DAYS } from "@/schemas/class";
import { RemedialEditDialog } from "./remedial-edit-dialog";
import { PendingTab } from "./pending-tab";

interface RemedialRow {
  id: string;
  studentId: string;
  remedialType: number;
  status: number;
  deduct: number;
  remedialDate: string | null;
  startTime: string | null;
  endTime: string | null;
  remark: string | null;
  student: { id: string; name: string; mobile: string | null };
  attendance: {
    id: string;
    status: number;
    schedule: {
      id: string;
      scheduleDate: string;
      startTime: string;
      endTime: string;
      class: { id: string; name: string };
    };
  } | null;
  schedule: {
    id: string;
    scheduleDate: string;
    startTime: string;
    endTime: string;
    class: { id: string; name: string };
  } | null;
}

const REMEDIAL_STATUS: Record<number, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  0: { label: "待补课", variant: "outline" },
  1: { label: "已补课", variant: "default" },
  2: { label: "已取消", variant: "destructive" },
};

const REMEDIAL_TYPE: Record<number, string> = { 1: "插班补课", 2: "单独补课" };

const PAGE_KEY = "/remedials";

export default function RemedialsPage() {
  const { data: remedials, total, loading, fetchData } = usePaginatedFetch<RemedialRow>();
  const { mutate } = useMutation();
  const { campusId } = useCampusStore();
  const [tab, setTab] = useState<string>(() => getPageState(PAGE_KEY, "tab", "pending"));
  const [page, setPage] = useState(() => getPageState(PAGE_KEY, "page", 1));
  const [keyword, setKeyword] = useState(() => getPageState(PAGE_KEY, "keyword", ""));
  const [statusFilter, setStatusFilter] = useState(() => getPageState(PAGE_KEY, "statusFilter", "all"));
  const [typeFilter, setTypeFilter] = useState(() => getPageState(PAGE_KEY, "typeFilter", "all"));
  const [pendingCount, setPendingCount] = useState<number>(0);

  const refreshPendingCount = useCallback(async () => {
    if (!campusId) return;
    try {
      // tab 徽标与 PendingTab 列表默认筛选同口径（最近 30 天）；列表切「全部」时徽标仍按默认窗口计数
      const res = await fetch(
        `/api/remedials/pending?campusId=${campusId}&countOnly=1&recentDays=${PENDING_REMEDIAL_DEFAULT_RECENT_DAYS}`,
      );
      const j = await res.json();
      if (j.success) setPendingCount(j.data.count || 0);
    } catch { /* ignore */ }
  }, [campusId]);

  useEffect(() => { refreshPendingCount(); }, [refreshPendingCount]);

  // 编辑弹窗状态
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [editData, setEditData] = useState<RemedialRow | null>(null);

  const stateRef = useRef({ tab, page, keyword, statusFilter, typeFilter });
  stateRef.current = { tab, page, keyword, statusFilter, typeFilter };
  useEffect(() => {
    return () => { usePageStateStore.getState().save(PAGE_KEY, stateRef.current); };
  }, []);

  const loadRemedials = useCallback(() => {
    if (!campusId) return;
    const params = new URLSearchParams({ page: String(page), pageSize: "20", campusId });
    if (keyword) params.set("keyword", keyword);
    if (statusFilter !== "all") params.set("status", statusFilter);
    if (typeFilter !== "all") params.set("remedialType", typeFilter);
    fetchData(`/api/remedials?${params}`);
  }, [campusId, page, keyword, statusFilter, typeFilter, fetchData]);

  useEffect(() => { loadRemedials(); }, [loadRemedials]);

  async function handleComplete(r: RemedialRow) {
    if (!confirm(`确认学生「${r.student.name}」已完成补课？`)) return;
    const result = await mutate(`/api/remedials/${r.id}`, "PUT", { _action: "complete" });
    if (!result) return;
    toast.success("已标记补课完成"); loadRemedials();
  }

  async function handleCancel(r: RemedialRow) {
    if (!confirm(`确定取消「${r.student.name}」的补课安排？`)) return;
    const result = await mutate(`/api/remedials/${r.id}`, "PUT", { _action: "cancel" });
    if (!result) return;
    toast.success("补课已取消"); loadRemedials();
  }

  function handleEdit(r: RemedialRow) {
    setEditData(r);
    setEditDialogOpen(true);
  }

  /** 格式化补课时间 */
  function formatRemedialTime(r: RemedialRow): string {
    if (r.remedialType === 1 && r.schedule) {
      return `${new Date(r.schedule.scheduleDate).toLocaleDateString("zh-CN", { timeZone: "UTC" })} ${r.schedule.startTime}-${r.schedule.endTime}`;
    }
    if (r.remedialDate) {
      return `${new Date(r.remedialDate).toLocaleDateString("zh-CN", { timeZone: "UTC" })} ${r.startTime || ""}-${r.endTime || ""}`;
    }
    return "待定";
  }

  const totalPages = Math.ceil(total / 20);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">补课管理</h1>
        <p className="mt-1 text-sm text-muted-foreground">统一查看待安排与已安排的补课任务</p>
      </div>

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList>
          <TabsTrigger value="pending">
            待安排
            {pendingCount > 0 && (
              <Badge variant="destructive" className="ml-1.5 h-4 min-w-4 px-1 text-[10px]">
                {pendingCount > 99 ? "99+" : pendingCount}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="scheduled">已安排补课</TabsTrigger>
        </TabsList>

        <TabsContent value="pending" className="mt-4">
          {campusId && (
            <PendingTab
              campusId={campusId}
              onChanged={() => { refreshPendingCount(); loadRemedials(); }}
              onSwitchToScheduled={(sf) => {
                if (sf) setStatusFilter(sf);
                setTab("scheduled");
              }}
            />
          )}
        </TabsContent>

        <TabsContent value="scheduled" className="mt-4 space-y-4">
      {/* 筛选栏 */}
      <div className="flex items-center gap-3 shrink-0">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input placeholder="搜索学生姓名..." value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { setPage(1); loadRemedials(); } }}
            className="pl-9" />
        </div>
        <Select value={statusFilter} onValueChange={(v) => { setStatusFilter(v); setPage(1); }}>
          <SelectTrigger className="w-[130px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部状态</SelectItem>
            <SelectItem value="0">待补课</SelectItem>
            <SelectItem value="1">已补课</SelectItem>
            <SelectItem value="2">已取消</SelectItem>
          </SelectContent>
        </Select>
        <Select value={typeFilter} onValueChange={(v) => { setTypeFilter(v); setPage(1); }}>
          <SelectTrigger className="w-[130px]"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部类型</SelectItem>
            <SelectItem value="1">插班补课</SelectItem>
            <SelectItem value="2">单独补课</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* 表格 */}
      {loading && remedials.length === 0 ? (
        <p className="text-center text-muted-foreground py-8">加载中...</p>
      ) : !loading && remedials.length === 0 ? (
        <div className="text-center py-16">
          <CalendarClock className="mx-auto h-12 w-12 text-muted-foreground/50" />
          <p className="mt-4 text-muted-foreground">暂无补课记录</p>
        </div>
      ) : (
        <div className="rounded-lg border overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-background">
              <TableRow>
                <TableHead>学生</TableHead>
                <TableHead>班级</TableHead>
                <TableHead>缺课日期</TableHead>
                <TableHead>补课方式</TableHead>
                <TableHead>扣课时</TableHead>
                <TableHead>补课时间</TableHead>
                <TableHead>状态</TableHead>
                <TableHead>备注</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {remedials.map((r) => {
                const st = REMEDIAL_STATUS[r.status] || { label: "未知", variant: "outline" as const };
                const className = r.attendance?.schedule?.class?.name || "-";
                const absenceDate = r.attendance?.schedule
                  ? `${new Date(r.attendance.schedule.scheduleDate).toLocaleDateString("zh-CN", { timeZone: "UTC" })} ${r.attendance.schedule.startTime}-${r.attendance.schedule.endTime}`
                  : "-";

                return (
                  <TableRow key={r.id}>
                    <TableCell className="font-medium">{r.student.name}</TableCell>
                    <TableCell className="text-sm">{className}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{absenceDate}</TableCell>
                    <TableCell>
                      <Badge variant="secondary" className="text-xs">
                        {REMEDIAL_TYPE[r.remedialType] || "未知"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-center">{r.deduct || "-"}</TableCell>
                    <TableCell className="text-xs">{formatRemedialTime(r)}</TableCell>
                    <TableCell><Badge variant={st.variant}>{st.label}</Badge></TableCell>
                    <TableCell className="text-xs text-muted-foreground max-w-[120px] truncate">
                      {r.remark || "-"}
                    </TableCell>
                    <TableCell className="text-right">
                      {r.status === 0 && (
                        <div className="flex justify-end gap-1">
                          <Button variant="ghost" size="icon" className="h-7 w-7"
                            onClick={() => handleEdit(r)} title="编辑">
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          {/* 插班补课由考勤自动完成，不显示手动完成按钮 */}
                          {r.remedialType === 2 && (
                            <Button variant="ghost" size="icon" className="h-7 w-7 text-green-600"
                              onClick={() => handleComplete(r)} title="标记完成">
                              <CheckCircle className="h-3.5 w-3.5" />
                            </Button>
                          )}
                          <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive"
                            onClick={() => handleCancel(r)} title="取消">
                            <XCircle className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      )}
                      {r.status === 0 && r.remedialType === 1 && (
                        <span className="text-[10px] text-muted-foreground">待考勤自动完成</span>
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
      {total > 0 && (
        <div className="flex items-center justify-between shrink-0">
          <p className="text-sm text-muted-foreground">共 {total} 条补课记录</p>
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

        </TabsContent>
      </Tabs>

      {/* 编辑弹窗 */}
      <RemedialEditDialog
        open={editDialogOpen}
        onOpenChange={setEditDialogOpen}
        campusId={campusId}
        remedial={editData}
        onSuccess={loadRemedials}
      />
    </div>
  );
}
