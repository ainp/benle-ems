"use client";

import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Pencil, Trash2, Plus, Download, CalendarDays } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { toast } from "sonner";
import { useMutation } from "@/hooks/use-fetch";
import { HOLIDAY_LEVEL_MAP } from "@/lib/holiday-presets";
import type { HolidayRow } from "./settings-types";
import { HolidayFormDialog } from "./holiday-form-dialog";
import { ImportHolidaysDialog } from "./import-holidays-dialog";

const currentYear = new Date().getFullYear();

export function HolidaysDataTab() {
  const { mutate } = useMutation();
  const [year, setYear] = useState(String(currentYear));
  const [years, setYears] = useState<number[]>([currentYear - 1, currentYear, currentYear + 1]);
  const [holidays, setHolidays] = useState<HolidayRow[]>([]);
  const [loading, setLoading] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editHoliday, setEditHoliday] = useState<HolidayRow | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  // 加载可选年份列表（已导入 + 已拉取 + 当前年附近）
  useEffect(() => {
    fetch("/api/holidays/years")
      .then((r) => r.json())
      .then((j) => { if (j.success && Array.isArray(j.data)) setYears(j.data); })
      .catch(() => {});
  }, [importOpen]); // 关闭导入弹窗后刷新（拉取新预设源后切回来能看到新年份）

  const loadHolidays = useCallback(() => {
    setLoading(true);
    fetch(`/api/holidays?year=${year}`)
      .then((r) => r.json())
      .then((j) => { if (j.success) setHolidays(j.data); })
      .finally(() => setLoading(false));
  }, [year]);

  useEffect(() => { loadHolidays(); }, [loadHolidays]);

  function openCreate() { setEditHoliday(null); setFormOpen(true); }
  function openEdit(h: HolidayRow) { setEditHoliday(h); setFormOpen(true); }

  async function handleDelete(h: HolidayRow) {
    if (!confirm(`确定删除假期「${h.name}」吗？`)) return;
    const result = await mutate(`/api/holidays/${h.id}`, "DELETE");
    if (!result) return;
    toast.success("已删除"); loadHolidays();
  }

  function formatDate(d: string) {
    return new Date(d).toLocaleDateString("zh-CN", { timeZone: "UTC", month: "2-digit", day: "2-digit" });
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Select value={year} onValueChange={setYear}>
            <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
            <SelectContent>
              {years.map((y) => (
                <SelectItem key={y} value={String(y)}>{y}年</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="text-sm text-muted-foreground">共 {holidays.length} 条</span>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setImportOpen(true)}>
            <Download className="mr-1 h-4 w-4" />快速导入
          </Button>
          <Button onClick={openCreate}>
            <Plus className="mr-1 h-4 w-4" />新增假期
          </Button>
        </div>
      </div>

      {loading ? (
        <p className="text-center py-8 text-muted-foreground">加载中...</p>
      ) : holidays.length === 0 ? (
        <EmptyState size="sm" icon={CalendarDays} title="暂无假期数据" description="点击「快速导入」导入年度法定假日" />
      ) : (
        <div className="rounded-lg border overflow-y-auto" style={{ maxHeight: "calc(100vh - 360px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>假期名称</TableHead>
                <TableHead>日期范围</TableHead>
                <TableHead>级别</TableHead>
                <TableHead>适用范围</TableHead>
                <TableHead>备注</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {holidays.map((h) => {
                const lv = HOLIDAY_LEVEL_MAP[h.level] || { label: "未知", variant: "outline" as const };
                return (
                  <TableRow key={h.id}>
                    <TableCell className="font-medium">{h.name}</TableCell>
                    <TableCell className="text-sm">
                      {formatDate(h.startDate)}
                      {h.startDate !== h.endDate && ` ~ ${formatDate(h.endDate)}`}
                    </TableCell>
                    <TableCell><Badge variant={lv.variant}>{lv.label}</Badge></TableCell>
                    <TableCell className="text-sm">{h.campus?.name || "全局"}</TableCell>
                    <TableCell className="text-sm text-muted-foreground max-w-[200px] truncate">{h.remark || "-"}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-1">
                        <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openEdit(h)}>
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => handleDelete(h)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <HolidayFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        editHoliday={editHoliday}
        year={Number(year)}
        onSuccess={loadHolidays}
      />

      <ImportHolidaysDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onSuccess={loadHolidays}
      />
    </div>
  );
}
