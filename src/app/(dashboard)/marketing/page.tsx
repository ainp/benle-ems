"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { DataTable } from "@/components/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Plus, Search, UserPlus } from "lucide-react";
import { useCampusStore } from "@/hooks/use-campus";
import { usePaginatedFetch, useMutation } from "@/hooks/use-fetch";
import { useRoleName } from "@/hooks/use-role-names";
import { getLeadColumns, type LeadRow } from "./lead-columns";
import dynamic from "next/dynamic";
const LeadFormDialog = dynamic(() => import("./lead-form-dialog").then(m => m.LeadFormDialog), { ssr: false });
const FollowUpFormDialog = dynamic(() => import("./[id]/follow-up-form-dialog").then(m => m.FollowUpFormDialog), { ssr: false });
import { toast } from "sonner";
import { usePageStateStore, getPageState } from "@/hooks/use-page-state";

const PROGRESS_OPTIONS = [
  { label: "全部阶段", value: "all" },
  { label: "首咨新增", value: "1" },
  { label: "跟进中", value: "2" },
  { label: "已约访", value: "3" },
  { label: "已到访", value: "4" },
  { label: "已成交", value: "5" },
  { label: "无效线索", value: "6" },
  { label: "流失", value: "7" },
];

type BoardFilter = "all" | "unfollowed" | "today";
type UnfollowedType = "all" | "overdueFirstTouch" | "overdueFollowUp" | "explicitUntouched";

const UNFOLLOWED_TYPE_OPTIONS: { label: string; value: UnfollowedType }[] = [
  { label: "全部未跟进", value: "all" },
  { label: "超时未首触 (>24h)", value: "overdueFirstTouch" },
  { label: "逾期未续触 (>7天)", value: "overdueFollowUp" },
  { label: "显式标记", value: "explicitUntouched" },
];

interface BoardCounts {
  unfollowedTotal: number;
  unfollowedByType: {
    overdueFirstTouch: number;
    overdueFollowUp: number;
    explicitUntouched: number;
  };
  newLeadsToday: number;
}

const PAGE_KEY = "/marketing";

export default function MarketingPage() {
  const router = useRouter();
  const { campusId } = useCampusStore();
  const { data, total, loading, fetchData } = usePaginatedFetch<LeadRow>();
  const { mutate: deleteMutate } = useMutation();

  const [page, setPage] = useState(() => getPageState(PAGE_KEY, "page", 1));
  const [pageSize, setPageSize] = useState(() => getPageState(PAGE_KEY, "pageSize", 20));
  const [keyword, setKeyword] = useState(() => getPageState(PAGE_KEY, "keyword", ""));
  const [progress, setProgress] = useState(() => getPageState(PAGE_KEY, "progress", "all"));
  const [boardFilter, setBoardFilter] = useState<BoardFilter>(
    () => getPageState(PAGE_KEY, "boardFilter", "all") as BoardFilter,
  );
  const [unfollowedType, setUnfollowedType] = useState<UnfollowedType>(
    () => getPageState(PAGE_KEY, "unfollowedType", "all") as UnfollowedType,
  );

  const [counts, setCounts] = useState<BoardCounts | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editLead, setEditLead] = useState<LeadRow | null>(null);
  const [followUpLead, setFollowUpLead] = useState<LeadRow | null>(null);

  const stateRef = useRef({ page, pageSize, keyword, progress, boardFilter, unfollowedType });
  stateRef.current = { page, pageSize, keyword, progress, boardFilter, unfollowedType };
  useEffect(() => {
    return () => { usePageStateStore.getState().save(PAGE_KEY, stateRef.current); };
  }, []);

  const loadData = useCallback(() => {
    if (!campusId) return;
    const params = new URLSearchParams({
      campusId,
      page: String(page),
      pageSize: String(pageSize),
    });

    let endpoint = "/api/leads";
    if (boardFilter === "unfollowed") {
      endpoint = "/api/leads/unfollowed";
      params.set("type", unfollowedType);
    } else if (boardFilter === "today") {
      endpoint = "/api/leads/today";
    } else {
      if (keyword) params.set("keyword", keyword);
      if (progress !== "all") params.set("followUpProgress", progress);
    }
    fetchData(`${endpoint}?${params}`);
  }, [campusId, page, pageSize, keyword, progress, boardFilter, unfollowedType, fetchData]);

  useEffect(() => { loadData(); }, [loadData]);

  const loadCounts = useCallback(async () => {
    if (!campusId) return;
    try {
      const res = await fetch(`/api/leads/board/counts?campusId=${campusId}`);
      const json = await res.json();
      if (res.ok && json.success) setCounts(json.data);
    } catch {
      // KPI 失败不阻塞主流程，列表仍可用
    }
  }, [campusId]);

  useEffect(() => { loadCounts(); }, [loadCounts]);

  function handleSearch() {
    setPage(1);
  }

  function switchBoardFilter(filter: BoardFilter) {
    setBoardFilter(filter);
    setPage(1);
    if (filter !== "unfollowed") setUnfollowedType("all");
  }

  function handleView(lead: LeadRow) {
    router.push(`/marketing/${lead.id}`);
  }

  function handleEdit(lead: LeadRow) {
    setEditLead(lead);
    setFormOpen(true);
  }

  function handleAddFollowUp(lead: LeadRow) {
    setFollowUpLead(lead);
  }

  async function handleDelete(lead: LeadRow) {
    if (!confirm(`确定删除线索「${lead.student.name}」吗？`)) return;
    const result = await deleteMutate(`/api/leads/${lead.id}`, "DELETE");
    if (!result) return;
    toast.success("删除成功");
    loadData();
    loadCounts();
  }

  const salesRoleName = useRoleName("sales");
  const columns = getLeadColumns({
    onView: handleView,
    onEdit: handleEdit,
    onDelete: handleDelete,
    onAddFollowUp: handleAddFollowUp,
    salesRoleName,
  });

  if (!campusId) {
    return (
      <div className="flex h-[50vh] items-center justify-center">
        <p className="text-muted-foreground">请先在左侧选择校区</p>
      </div>
    );
  }

  function chipClasses(active: boolean) {
    return [
      "inline-flex items-center gap-1 px-3 py-1.5 rounded-md text-sm transition-colors cursor-pointer border",
      active
        ? "bg-primary text-primary-foreground border-primary"
        : "bg-background hover:bg-accent border-border text-foreground",
    ].join(" ");
  }

  // 按当前筛选场景给出贴切的空状态：未跟进/今日为筛选结果（不引导新增），全部+无筛选才是真·首次空态
  const isFilteredView =
    boardFilter !== "all" || keyword.trim() !== "" || progress !== "all";
  const leadEmptyState =
    boardFilter === "unfollowed" ? (
      <EmptyState size="sm" icon={UserPlus} title="暂无未跟进线索" description="该范围内的线索都已跟进，做得不错" />
    ) : boardFilter === "today" ? (
      <EmptyState size="sm" icon={UserPlus} title="今日暂无新增线索" description="新线索进来后会出现在这里" />
    ) : isFilteredView ? (
      <EmptyState size="sm" icon={Search} title="没有匹配的线索" description="换个关键词或调整阶段筛选试试" />
    ) : (
      <EmptyState
        size="sm"
        icon={UserPlus}
        title="暂无线索"
        description="新增第一条销售线索，开始跟进、约访与成交转化"
        action={
          <Button onClick={() => { setEditLead(null); setFormOpen(true); }}>
            <Plus className="mr-2 h-4 w-4" />新增线索
          </Button>
        }
      />
    );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">线索管理</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            管理销售线索、沟通记录和到访信息
          </p>
        </div>
        <Button
          onClick={() => {
            setEditLead(null);
            setFormOpen(true);
          }}
        >
          <Plus className="mr-2 h-4 w-4" />
          新增线索
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={chipClasses(boardFilter === "all")}
          onClick={() => switchBoardFilter("all")}
        >
          全部线索
        </button>
        <button
          type="button"
          className={chipClasses(boardFilter === "unfollowed")}
          onClick={() => switchBoardFilter("unfollowed")}
        >
          未跟进
          {counts && (
            <span className="ml-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-destructive px-1.5 text-xs text-destructive-foreground">
              {counts.unfollowedTotal}
            </span>
          )}
        </button>
        <button
          type="button"
          className={chipClasses(boardFilter === "today")}
          onClick={() => switchBoardFilter("today")}
        >
          今日新增
          {counts && (
            <span className="ml-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-xs text-primary-foreground">
              {counts.newLeadsToday}
            </span>
          )}
        </button>

        {boardFilter === "unfollowed" && (
          <Select
            value={unfollowedType}
            onValueChange={(v) => {
              setUnfollowedType(v as UnfollowedType);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-[200px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {UNFOLLOWED_TYPE_OPTIONS.map((opt) => {
                const cnt =
                  opt.value === "all"
                    ? counts?.unfollowedTotal
                    : counts?.unfollowedByType[opt.value];
                return (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label} {cnt !== undefined ? `(${cnt})` : ""}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        )}
      </div>

      {boardFilter === "all" && (
        <div className="flex items-center gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="搜索姓名或手机号..."
              value={keyword}
              onChange={(e) => setKeyword(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSearch()}
              className="pl-9"
            />
          </div>
          <Select value={progress} onValueChange={(v) => { setProgress(v); setPage(1); }}>
            <SelectTrigger className="w-[140px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {PROGRESS_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" onClick={handleSearch}>搜索</Button>
        </div>
      )}

      <DataTable
        columns={columns}
        data={data}
        total={total}
        page={page}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        loading={loading}
        emptyState={leadEmptyState}
      />

      <LeadFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        campusId={campusId}
        editData={editLead}
        onSuccess={() => { loadData(); loadCounts(); }}
      />

      {followUpLead && (
        <FollowUpFormDialog
          open={!!followUpLead}
          onOpenChange={(open) => { if (!open) setFollowUpLead(null); }}
          leadId={followUpLead.id}
          studentId={followUpLead.student.id}
          campusId={campusId}
          onSuccess={() => { setFollowUpLead(null); loadData(); loadCounts(); }}
        />
      )}
    </div>
  );
}
