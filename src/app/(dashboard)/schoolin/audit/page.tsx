"use client";

import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { usePaginatedFetch } from "@/hooks/use-fetch";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import {
  SCHOOLIN_AUDIT_ACTION_LABELS,
  type SchoolInAuditAction,
} from "@/services/schoolin-audit.service";

interface AuditLog {
  id: string;
  userId: string;
  action: SchoolInAuditAction;
  source: "pc" | "mini";
  targetSchoolDictId: string | null;
  grade: number | null;
  classNo: number | null;
  resultCount: number;
  ip: string | null;
  ua: string | null;
  createdAt: string;
}

export default function SchoolInAuditPage() {
  const [userId, setUserId] = useState("");
  const [action, setAction] = useState<string>("all");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 30;
  const { data, total, loading, fetchData } = usePaginatedFetch<AuditLog>();

  useEffect(() => {
    const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
    if (userId.trim()) params.set("userId", userId.trim());
    if (action !== "all") params.set("action", action);
    if (startDate) params.set("startDate", new Date(startDate).toISOString());
    if (endDate) params.set("endDate", new Date(endDate).toISOString());
    fetchData(`/api/admin/schoolin/audit-logs?${params}`);
  }, [userId, action, startDate, endDate, page, fetchData]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="flex h-[calc(100vh-3.5rem)] flex-col p-4">
      <div className="mb-4 flex items-center gap-3">
        <Link href="/schoolin"><Button variant="ghost" size="sm"><ArrowLeft className="h-4 w-4" /> 返回校英</Button></Link>
        <h1 className="text-lg font-semibold">校英 SchoolIn 审计日志</h1>
        <Badge variant="secondary">总 {total} 条</Badge>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Input placeholder="用户 ID（精确）" value={userId} onChange={(e) => { setUserId(e.target.value); setPage(1); }} />
        <Select value={action} onValueChange={(v) => { setAction(v); setPage(1); }}>
          <SelectTrigger><SelectValue placeholder="行为" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部行为</SelectItem>
            <SelectItem value="view_schools">查学校列表</SelectItem>
            <SelectItem value="view_classes">查班级列表</SelectItem>
            <SelectItem value="view_classmates">查校友</SelectItem>
          </SelectContent>
        </Select>
        <Input type="date" value={startDate} onChange={(e) => { setStartDate(e.target.value); setPage(1); }} placeholder="开始日期" />
        <Input type="date" value={endDate} onChange={(e) => { setEndDate(e.target.value); setPage(1); }} placeholder="结束日期" />
      </div>

      <div className="flex-1 overflow-y-auto rounded-md border">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-muted">
            <tr className="text-left">
              <th className="p-2 font-medium">时间</th>
              <th className="p-2 font-medium">用户 ID</th>
              <th className="p-2 font-medium">行为</th>
              <th className="p-2 font-medium">来源</th>
              <th className="p-2 font-medium">学校</th>
              <th className="p-2 font-medium">班级</th>
              <th className="p-2 font-medium">结果数</th>
              <th className="p-2 font-medium">IP</th>
            </tr>
          </thead>
          <tbody>
            {loading && <tr><td colSpan={8} className="p-4 text-center text-muted-foreground">加载中...</td></tr>}
            {!loading && data.length === 0 && <tr><td colSpan={8} className="p-4 text-center text-muted-foreground">无审计记录</td></tr>}
            {data.map((row) => (
              <tr key={row.id} className="border-t hover:bg-muted/30">
                <td className="p-2 whitespace-nowrap">{new Date(row.createdAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" })}</td>
                <td className="p-2 font-mono text-xs">{row.userId.slice(0, 12)}...</td>
                <td className="p-2"><Badge variant="outline">{SCHOOLIN_AUDIT_ACTION_LABELS[row.action]}</Badge></td>
                <td className="p-2"><Badge variant={row.source === "mini" ? "secondary" : "outline"}>{row.source}</Badge></td>
                <td className="p-2 font-mono text-xs">{row.targetSchoolDictId?.slice(-8) ?? "—"}</td>
                <td className="p-2">{row.grade !== null && row.classNo !== null ? `${row.grade}年${row.classNo}班` : "—"}</td>
                <td className="p-2">{row.resultCount}</td>
                <td className="p-2 font-mono text-xs">{row.ip ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-3 flex items-center justify-between text-sm">
        <span className="text-muted-foreground">第 {page} / {totalPages} 页</span>
        <div className="flex gap-2">
          <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>上一页</Button>
          <Button size="sm" variant="outline" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>下一页</Button>
        </div>
      </div>
    </div>
  );
}
