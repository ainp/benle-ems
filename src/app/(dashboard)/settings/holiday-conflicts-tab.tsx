"use client";

import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { toast } from "sonner";
import { Loader2, X, EyeOff, Eye } from "lucide-react";

type ConflictItem = {
  scheduleId: string;
  scheduleNo: string;
  scheduleDate: string;
  startTime: string;
  endTime: string;
  classId: string;
  className: string;
  campusId: string;
  campusName: string;
  teacherId: string | null;
  teacherName: string | null;
  status: number;
  dismissed: boolean;
  holidayId: string;
  holidayName: string;
  holidayLevel: number;
};

export function HolidayConflictsTab() {
  const [items, setItems] = useState<ConflictItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [includeDismissed, setIncludeDismissed] = useState(false);
  const [acting, setActing] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const sp = new URLSearchParams();
      if (includeDismissed) sp.set("includeDismissed", "true");
      const res = await fetch(`/api/schedule-holiday-conflicts?${sp.toString()}`);
      const j = await res.json();
      if (j.success) setItems(j.data);
      else toast.error(j.error?.message ?? "加载失败");
    } catch {
      toast.error("网络错误");
    } finally {
      setLoading(false);
    }
  }, [includeDismissed]);

  useEffect(() => { load(); }, [load]);

  async function act(scheduleId: string, action: "cancel" | "dismiss" | "undismiss") {
    if (action === "cancel" && !confirm("确认取消该排课？此操作会把该课改为已取消状态")) return;
    setActing(scheduleId + action);
    try {
      const res = await fetch(`/api/schedule-holiday-conflicts/${scheduleId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const j = await res.json();
      if (j.success) {
        toast.success(action === "cancel" ? "已取消排课" : action === "dismiss" ? "已忽略" : "已恢复");
        load();
      } else {
        toast.error(j.error?.message ?? "操作失败");
      }
    } finally {
      setActing(null);
    }
  }

  const visibleItems = items;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <p className="text-sm text-muted-foreground">
          {loading ? "扫描中..." : `共 ${visibleItems.length} 条冲突`}
        </p>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none">
          <input
            type="checkbox"
            checked={includeDismissed}
            onChange={(e) => setIncludeDismissed(e.target.checked)}
            className="cursor-pointer"
          />
          包含已忽略
        </label>
        <Button variant="outline" size="sm" onClick={load} className="ml-auto">重新扫描</Button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-12 text-muted-foreground">
          <Loader2 className="w-4 h-4 mr-2 animate-spin" />扫描中...
        </div>
      ) : visibleItems.length === 0 ? (
        <p className="text-center text-muted-foreground py-8">
          ✅ 暂无冲突。{!includeDismissed && "（勾选\"包含已忽略\"查看曾忽略的项）"}
        </p>
      ) : (
        <div className="rounded-lg border overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>日期</TableHead>
                <TableHead>时间</TableHead>
                <TableHead>班级</TableHead>
                <TableHead>校区</TableHead>
                <TableHead>教师</TableHead>
                <TableHead>命中假期</TableHead>
                <TableHead>状态</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleItems.map((it) => (
                <TableRow key={`${it.scheduleId}_${it.holidayId}`} className={it.dismissed ? "opacity-60" : ""}>
                  <TableCell className="font-mono text-xs">{it.scheduleDate}</TableCell>
                  <TableCell className="text-xs">{it.startTime}~{it.endTime}</TableCell>
                  <TableCell>{it.className}</TableCell>
                  <TableCell className="text-xs">{it.campusName}</TableCell>
                  <TableCell className="text-xs">{it.teacherName ?? "-"}</TableCell>
                  <TableCell>
                    <Badge variant="destructive" className="text-xs">{it.holidayName}</Badge>
                  </TableCell>
                  <TableCell>
                    {it.dismissed ? (
                      <Badge variant="secondary" className="text-xs">已忽略</Badge>
                    ) : (
                      <Badge variant="outline" className="text-xs text-amber-600 border-amber-300">待处理</Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      {!it.dismissed ? (
                        <>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 text-destructive"
                            onClick={() => act(it.scheduleId, "cancel")}
                            disabled={acting !== null}
                          >
                            <X className="w-3 h-3 mr-1" />取消排课
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7"
                            onClick={() => act(it.scheduleId, "dismiss")}
                            disabled={acting !== null}
                          >
                            <EyeOff className="w-3 h-3 mr-1" />忽略
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7"
                          onClick={() => act(it.scheduleId, "undismiss")}
                          disabled={acting !== null}
                        >
                          <Eye className="w-3 h-3 mr-1" />恢复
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
    </div>
  );
}
