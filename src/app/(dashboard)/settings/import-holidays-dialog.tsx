"use client";

import { useState, useEffect, useCallback } from "react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Check, Loader2 } from "lucide-react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { toast } from "sonner";
import { HOLIDAY_LEVEL_MAP } from "@/lib/holiday-presets";
import type { HolidayPreset } from "@/lib/holiday-presets";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess: () => void;
}

type SourceListItem = { year: number; count: number; source: string };

export function ImportHolidaysDialog({ open, onOpenChange, onSuccess }: Props) {
  const [years, setYears] = useState<SourceListItem[]>([]);
  const [year, setYear] = useState<string>("");
  const [presets, setPresets] = useState<HolidayPreset[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  /** 用户调整后的级别覆盖，未调整的项使用预设默认级别 */
  const [levelOverride, setLevelOverride] = useState<Record<string, 1 | 2>>({});
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // 加载已有的年份列表
  const loadYears = useCallback(async () => {
    try {
      const res = await fetch("/api/holiday-preset-sources");
      const j = await res.json();
      if (j.success) {
        setYears(j.data);
        if (j.data.length > 0 && !year) {
          const def = String(j.data.find((y: SourceListItem) => y.year === new Date().getFullYear())?.year ?? j.data[0].year);
          setYear(def);
        }
      }
    } catch {
      toast.error("加载年份列表失败");
    }
  }, [year]);

  // 加载某年的预设详情
  const loadPresets = useCallback(async (y: string) => {
    if (!y) return;
    setLoading(true);
    try {
      const res = await fetch(`/api/holiday-preset-sources/${y}`);
      const j = await res.json();
      if (j.success) {
        const items: HolidayPreset[] = j.data.items ?? [];
        setPresets(items);
        // 默认全选
        setSelected(new Set(items.map((h) => `${h.name}_${h.startDate}`)));
        setLevelOverride({});
      } else {
        setPresets(null);
        toast.error(j.error?.message ?? "加载预设失败");
      }
    } catch {
      toast.error("网络错误");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { if (open) loadYears(); }, [open, loadYears]);
  useEffect(() => { if (year) loadPresets(year); }, [year, loadPresets]);

  function itemKey(h: HolidayPreset) { return `${h.name}_${h.startDate}`; }

  function toggleItem(h: HolidayPreset) {
    const k = itemKey(h);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  }

  function toggleAll() {
    if (!presets) return;
    if (selected.size === presets.length) setSelected(new Set());
    else setSelected(new Set(presets.map(itemKey)));
  }

  function setLevel(h: HolidayPreset, level: 1 | 2) {
    setLevelOverride((p) => ({ ...p, [itemKey(h)]: level }));
  }

  function getLevel(h: HolidayPreset): 1 | 2 {
    return levelOverride[itemKey(h)] ?? h.level;
  }

  async function handleImport() {
    if (!presets) return;
    if (selected.size === 0) { toast.error("请至少选择一条假期"); return; }
    setSubmitting(true);
    try {
      const items = presets
        .filter((h) => selected.has(itemKey(h)))
        .map((h) => ({ name: h.name, level: getLevel(h) }));
      const res = await fetch("/api/holidays/import", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year: Number(year), items }),
      });
      const j = await res.json();
      if (j.success) {
        const { imported, total, conflictCount } = j.data;
        const skip = imported < total ? `，跳过 ${total - imported} 条（已存在）` : "";
        const conflict = conflictCount > 0
          ? `；发现 ${conflictCount} 条排课与新假期冲突，请到「假期冲突」Tab 处理`
          : "";
        toast.success(`导入完成：新增 ${imported} 条${skip}${conflict}`, {
          duration: conflictCount > 0 ? 8000 : 3000,
        });
        onOpenChange(false);
        onSuccess();
      } else {
        toast.error(j.error?.message || "导入失败");
      }
    } catch {
      toast.error("导入请求失败");
    } finally {
      setSubmitting(false);
    }
  }

  function formatDate(d: string) { return d.slice(5).replace("-", "/"); }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>快速导入年度法定假日</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <label className="text-sm font-medium">年份</label>
            <Select value={year} onValueChange={setYear}>
              <SelectTrigger className="w-32"><SelectValue placeholder="选择年份" /></SelectTrigger>
              <SelectContent>
                {years.map((y) => (
                  <SelectItem key={y.year} value={String(y.year)}>{y.year} 年（{y.count} 条）</SelectItem>
                ))}
              </SelectContent>
            </Select>
            {presets && (
              <Button variant="ghost" size="sm" onClick={toggleAll}>
                {selected.size === presets.length ? "取消全选" : "全选"}
              </Button>
            )}
            <span className="text-xs text-muted-foreground ml-auto">
              没有需要的年份？请到 <strong>预设数据源</strong> Tab 中拉取
            </span>
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              <Loader2 className="w-4 h-4 mr-2 animate-spin" />加载中...
            </div>
          ) : !presets || presets.length === 0 ? (
            <p className="text-center text-sm text-muted-foreground py-4">暂无该年份的预设数据</p>
          ) : (
            <div className="max-h-[55vh] overflow-y-auto border rounded-md divide-y">
              {presets.map((h) => {
                const k = itemKey(h);
                const isSelected = selected.has(k);
                const lv = HOLIDAY_LEVEL_MAP[getLevel(h)];
                return (
                  <div key={k} className={`flex items-center gap-3 px-3 py-2 ${isSelected ? "bg-primary/5" : ""}`}>
                    <button
                      type="button"
                      onClick={() => toggleItem(h)}
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded border ${isSelected ? "border-primary bg-primary text-primary-foreground" : "border-muted-foreground/30"}`}
                    >
                      {isSelected && <Check className="h-3 w-3" />}
                    </button>
                    <div className="flex-1 min-w-0 cursor-pointer" onClick={() => toggleItem(h)}>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium">{h.name}</span>
                        <Badge variant={lv.variant} className="text-xs">{lv.label}</Badge>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {formatDate(h.startDate)}
                        {h.startDate !== h.endDate && ` ~ ${formatDate(h.endDate)}`}
                        {h.remark && ` · ${h.remark}`}
                      </p>
                    </div>
                    {/* 级别可编辑 */}
                    <Select
                      value={String(getLevel(h))}
                      onValueChange={(v) => setLevel(h, Number(v) as 1 | 2)}
                    >
                      <SelectTrigger className="w-32 h-8 text-xs"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="1">强制停课</SelectItem>
                        <SelectItem value="2">建议停课</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                );
              })}
            </div>
          )}

          <p className="text-xs text-muted-foreground">
            已选择 {selected.size} 条。已存在的同名假期将自动跳过，不会重复导入。
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>取消</Button>
          <Button onClick={handleImport} disabled={submitting || selected.size === 0}>
            {submitting ? "导入中..." : `确认导入 (${selected.size})`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
