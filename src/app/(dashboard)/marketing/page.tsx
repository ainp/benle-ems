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
import { Plus, Search } from "lucide-react";
import { useCampusStore } from "@/hooks/use-campus";
import { usePaginatedFetch, useMutation } from "@/hooks/use-fetch";
import { useRoleName } from "@/hooks/use-role-names";
import { getLeadColumns, type LeadRow } from "./lead-columns";
import dynamic from "next/dynamic";
const LeadFormDialog = dynamic(() => import("./lead-form-dialog").then(m => m.LeadFormDialog), { ssr: false });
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

  // 弹窗状态
  const [formOpen, setFormOpen] = useState(false);
  const [editLead, setEditLead] = useState<LeadRow | null>(null);

  const stateRef = useRef({ page, pageSize, keyword, progress });
  stateRef.current = { page, pageSize, keyword, progress };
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
    if (keyword) params.set("keyword", keyword);
    if (progress !== "all") params.set("followUpProgress", progress);
    fetchData(`/api/leads?${params}`);
  }, [campusId, page, pageSize, keyword, progress, fetchData]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  function handleSearch() {
    setPage(1);
    // page 变化会通过 useEffect → loadData 自动触发请求
  }

  function handleView(lead: LeadRow) {
    router.push(`/marketing/${lead.id}`);
  }

  function handleEdit(lead: LeadRow) {
    setEditLead(lead);
    setFormOpen(true);
  }

  async function handleDelete(lead: LeadRow) {
    if (!confirm(`确定删除线索「${lead.student.name}」吗？`)) return;
    const result = await deleteMutate(`/api/leads/${lead.id}`, "DELETE");
    if (result) {
      toast.success("删除成功");
      loadData();
    } else {
      toast.error("删除失败");
    }
  }

  const salesRoleName = useRoleName("sales");
  const columns = getLeadColumns({
    onView: handleView,
    onEdit: handleEdit,
    onDelete: handleDelete,
    salesRoleName,
  });

  if (!campusId) {
    return (
      <div className="flex h-[50vh] items-center justify-center">
        <p className="text-muted-foreground">请先在左侧选择校区</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* 页面标题 + 操作按钮 */}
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

      {/* 搜索筛选栏 */}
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
        <Button variant="outline" onClick={handleSearch}>
          搜索
        </Button>
      </div>

      {/* 数据表格 */}
      <DataTable
        columns={columns}
        data={data}
        total={total}
        page={page}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        loading={loading}
      />

      {/* 创建/编辑弹窗 */}
      <LeadFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        campusId={campusId}
        editData={editLead}
        onSuccess={loadData}
      />
    </div>
  );
}
