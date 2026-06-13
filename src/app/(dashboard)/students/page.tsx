"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DataTable } from "@/components/data-table";
import { EmptyState } from "@/components/ui/empty-state";
import { Plus, Search, Users } from "lucide-react";
import { useCampusStore } from "@/hooks/use-campus";
import { usePaginatedFetch, useMutation } from "@/hooks/use-fetch";
import { useRoleName } from "@/hooks/use-role-names";
import { getStudentColumns, type StudentRow } from "./student-columns";
import dynamic from "next/dynamic";
const StudentFormDialog = dynamic(() => import("./student-form-dialog").then(m => m.StudentFormDialog), { ssr: false });
import { toast } from "sonner";
import { usePageStateStore, getPageState } from "@/hooks/use-page-state";

const PAGE_KEY = "/students";

export default function StudentsPage() {
  const router = useRouter();
  const { campusId } = useCampusStore();
  const { data, total, loading, fetchData } = usePaginatedFetch<StudentRow>();
  const { mutate: deleteMutate } = useMutation();

  const [page, setPage] = useState(() => getPageState(PAGE_KEY, "page", 1));
  const [pageSize, setPageSize] = useState(() => getPageState(PAGE_KEY, "pageSize", 20));
  const [keyword, setKeyword] = useState(() => getPageState(PAGE_KEY, "keyword", ""));
  const [formOpen, setFormOpen] = useState(false);
  const [editStudent, setEditStudent] = useState<StudentRow | null>(null);
  const [batchCreating, setBatchCreating] = useState(false);

  // 保存页面状态到 store（组件卸载时）
  const stateRef = useRef({ page, pageSize, keyword });
  stateRef.current = { page, pageSize, keyword };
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
    fetchData(`/api/students?${params}`);
  }, [campusId, page, pageSize, keyword, fetchData]);

  useEffect(() => { loadData(); }, [loadData]);

  const salesRoleName = useRoleName("sales");
  const columns = getStudentColumns({
    salesRoleName,
    onView: (s) => router.push(`/students/${s.id}`),
    onEdit: (s) => { setEditStudent(s); setFormOpen(true); },
    onDelete: async (s) => {
      if (!confirm(`确定删除学生「${s.name}」吗？`)) return;
      const result = await deleteMutate(`/api/students/${s.id}`, "DELETE");
      if (!result) return;
      toast.success("删除成功"); loadData();
    },
  });

  async function handleBatchCreateMember() {
    if (!confirm("将为所有有手机号但无家长账号的学生自动创建家长账号，是否继续？")) return;
    setBatchCreating(true);
    try {
      const res = await fetch("/api/students/batch-create-member", { method: "POST" });
      const json = await res.json();
      if (json.success) {
        toast.success(json.data.message);
      } else {
        toast.error(json.error?.message || "批量创建失败");
      }
    } catch {
      toast.error("请求失败");
    } finally {
      setBatchCreating(false);
    }
  }

  if (!campusId) {
    return (
      <div className="flex h-[50vh] items-center justify-center">
        <p className="text-muted-foreground">请先在左侧选择校区</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">学生管理</h1>
          <p className="mt-1 text-sm text-muted-foreground">管理学生信息、标签和详细资料</p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={handleBatchCreateMember} disabled={batchCreating}>
            <Users className="mr-2 h-4 w-4" />{batchCreating ? "处理中..." : "批量创建家长账号"}
          </Button>
          <Button onClick={() => { setEditStudent(null); setFormOpen(true); }}>
            <Plus className="mr-2 h-4 w-4" />新增学生
          </Button>
        </div>
      </div>

      <div className="flex items-center gap-3">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="搜索姓名或手机号..."
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && setPage(1)}
            className="pl-9"
          />
        </div>
        <Button variant="outline" onClick={() => setPage(1)}>搜索</Button>
      </div>

      <DataTable
        columns={columns}
        data={data}
        total={total}
        page={page}
        pageSize={pageSize}
        onPageChange={setPage}
        onPageSizeChange={setPageSize}
        loading={loading}
        emptyState={
          <EmptyState
            size="sm"
            icon={Users}
            title={keyword ? "没有匹配的学生" : "暂无学生"}
            description={keyword ? "换个姓名或手机号搜索试试" : "新增学生后，即可建立家长账号、报名下单与排班"}
            action={
              keyword ? undefined : (
                <Button onClick={() => { setEditStudent(null); setFormOpen(true); }}>
                  <Plus className="mr-2 h-4 w-4" />新增学生
                </Button>
              )
            }
          />
        }
      />

      <StudentFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        campusId={campusId}
        editData={editStudent}
        onSuccess={loadData}
      />
    </div>
  );
}
