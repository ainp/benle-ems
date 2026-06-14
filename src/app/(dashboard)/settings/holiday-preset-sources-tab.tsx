"use client";

import { useEffect, useState, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import { Eye, RefreshCw, Trash2, Loader2, Download, Database } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { format } from "date-fns";
import { toast } from "sonner";
import { HOLIDAY_LEVEL_MAP, type HolidayPreset } from "@/lib/holiday-presets";

type SourceRow = {
  id: string;
  year: number;
  source: string;
  count: number;
  fetchedAt: string;
};

export function HolidayPresetSourcesTab() {
  const [rows, setRows] = useState<SourceRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetchYear, setFetchYear] = useState<string>(String(new Date().getFullYear() + 1));
  const [fetching, setFetching] = useState(false);

  const [previewYear, setPreviewYear] = useState<number | null>(null);
  const [previewItems, setPreviewItems] = useState<HolidayPreset[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/holiday-preset-sources");
      const j = await res.json();
      if (j.success) setRows(j.data);
      else toast.error(j.error?.message ?? "加载失败");
    } catch {
      toast.error("网络错误");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function doFetch(year: number) {
    setFetching(true);
    try {
      const res = await fetch(`/api/holiday-preset-sources`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year }),
      });
      const j = await res.json();
      if (j.success) {
        toast.success(`拉取成功：${year} 年共 ${j.data.count} 条`);
        load();
      } else {
        toast.error(j.error?.message ?? "拉取失败");
      }
    } catch (e) {
      toast.error("网络错误：" + (e instanceof Error ? e.message : ""));
    } finally {
      setFetching(false);
    }
  }

  async function handleDelete(year: number) {
    if (!confirm(`删除 ${year} 年的预设源？\n（仅删除模板，不影响已导入到假期表的数据）`)) return;
    const res = await fetch(`/api/holiday-preset-sources/${year}`, { method: "DELETE" });
    const j = await res.json();
    if (j.success) { toast.success(`已删除 ${year} 年预设源`); load(); }
    else toast.error(j.error?.message ?? "删除失败");
  }

  async function openPreview(year: number) {
    setPreviewYear(year);
    setPreviewLoading(true);
    setPreviewItems([]);
    try {
      const res = await fetch(`/api/holiday-preset-sources/${year}`);
      const j = await res.json();
      if (j.success) setPreviewItems(j.data.items);
    } finally {
      setPreviewLoading(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium">拉取新年份预设</span>
        <Input
          type="number"
          min={2020}
          max={2100}
          value={fetchYear}
          onChange={(e) => setFetchYear(e.target.value)}
          className="w-24 h-8"
        />
        <Button
          size="sm"
          onClick={() => doFetch(Number(fetchYear))}
          disabled={fetching || !fetchYear}
        >
          {fetching ? <Loader2 className="w-3 h-3 mr-1 animate-spin" /> : <Download className="w-3 h-3 mr-1" />}
          拉取
        </Button>
        <span className="text-xs text-muted-foreground ml-auto">
          数据来源 holiday-cn（可在<strong>代理设置</strong>中修改 CDN 地址）
        </span>
      </div>

      {loading ? (
        <p className="text-center py-8 text-muted-foreground">加载中...</p>
      ) : rows.length === 0 ? (
        <EmptyState size="sm" icon={Database} title="暂无预设数据" description="请先拉取年份" />
      ) : (
        <div className="rounded-lg border overflow-y-auto" style={{ maxHeight: "calc(100vh - 300px)" }}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>年份</TableHead>
                <TableHead>来源</TableHead>
                <TableHead>条数</TableHead>
                <TableHead>最近更新</TableHead>
                <TableHead className="text-right">操作</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="font-medium">{row.year}</TableCell>
                  <TableCell>
                    <Badge variant={row.source === "manual" ? "secondary" : "default"} className="text-xs">
                      {row.source === "manual" ? "手工" : row.source}
                    </Badge>
                  </TableCell>
                  <TableCell>{row.count}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {format(new Date(row.fetchedAt), "yyyy-MM-dd HH:mm")}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1">
                      <Button variant="ghost" size="icon" className="h-7 w-7" onClick={() => openPreview(row.year)}>
                        <Eye className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7"
                        onClick={() => doFetch(row.year)}
                        disabled={fetching}
                        title="重新从 holiday-cn 拉取覆盖"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </Button>
                      <Button variant="ghost" size="icon" className="h-7 w-7 text-destructive" onClick={() => handleDelete(row.year)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={previewYear !== null} onOpenChange={(o) => { if (!o) setPreviewYear(null); }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader><DialogTitle>{previewYear} 年预设明细</DialogTitle></DialogHeader>
          {previewLoading ? (
            <div className="text-center py-6"><Loader2 className="w-4 h-4 animate-spin inline mr-2" />加载中</div>
          ) : (
            <div className="max-h-[60vh] overflow-y-auto border rounded-md divide-y">
              {previewItems.map((h, idx) => {
                const lv = HOLIDAY_LEVEL_MAP[h.level] ?? { label: "未知", variant: "outline" as const };
                return (
                  <div key={idx} className="flex items-center gap-3 px-3 py-2 text-sm">
                    <span className="font-medium min-w-[100px]">{h.name}</span>
                    <span className="text-muted-foreground font-mono text-xs">
                      {h.startDate.slice(5)}{h.startDate !== h.endDate && `~${h.endDate.slice(5)}`}
                    </span>
                    <Badge variant={lv.variant} className="text-xs">{lv.label}</Badge>
                    {h.remark && <span className="text-xs text-muted-foreground">{h.remark}</span>}
                  </div>
                );
              })}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
