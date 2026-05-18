"use client";

import { useMemo, useState } from "react";
import { CalendarRange } from "lucide-react";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import {
  PRESET_LABELS,
  presetToRange,
  type DateRange,
  type RangeCompareMode,
  type RangePreset,
} from "@/lib/date-range";

interface DateRangePickerProps {
  value: { preset: RangePreset; range: DateRange | null; compare: RangeCompareMode };
  onChange: (next: { preset: RangePreset; range: DateRange | null; compare: RangeCompareMode }) => void;
  /** 是否禁用 custom（W1 骨架阶段默认 true，等接入 react-day-picker 再放开） */
  disableCustom?: boolean;
}

const COMPARE_LABELS: Record<RangeCompareMode, string> = {
  none: "不对比",
  yoy: "同比（去年同期）",
  mom: "环比（上月同期）",
  wow: "周环比（上周同期）",
};

export function DateRangePicker({ value, onChange, disableCustom = true }: DateRangePickerProps) {
  const [open, setOpen] = useState(false);
  const display = useMemo(() => {
    if (!value.range) return PRESET_LABELS[value.preset];
    return `${format(value.range.from, "yyyy-MM-dd")} ~ ${format(value.range.to, "yyyy-MM-dd")}`;
  }, [value]);

  const choosePreset = (preset: RangePreset) => {
    const range = presetToRange(preset);
    onChange({ preset, range, compare: value.compare });
    if (preset !== "custom") setOpen(false);
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="min-w-[14rem] justify-start gap-2">
          <CalendarRange className="size-4" />
          <span className="truncate">{display}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72 p-3" align="start">
        <div className="space-y-3">
          <div>
            <Label className="text-xs text-muted-foreground">时间范围</Label>
            <div className="mt-2 grid grid-cols-2 gap-1.5">
              {(Object.keys(PRESET_LABELS) as RangePreset[]).map((p) => {
                const disabled = p === "custom" && disableCustom;
                return (
                  <Button
                    key={p}
                    size="sm"
                    variant={value.preset === p ? "default" : "outline"}
                    onClick={() => choosePreset(p)}
                    disabled={disabled}
                    className={cn("text-xs h-8 justify-start", disabled && "opacity-50")}
                  >
                    {PRESET_LABELS[p]}
                  </Button>
                );
              })}
            </div>
          </div>
          <div>
            <Label className="text-xs text-muted-foreground">对比方式</Label>
            <Select
              value={value.compare}
              onValueChange={(v) => onChange({ ...value, compare: v as RangeCompareMode })}
            >
              <SelectTrigger className="mt-2 h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(Object.keys(COMPARE_LABELS) as RangeCompareMode[]).map((m) => (
                  <SelectItem key={m} value={m}>
                    {COMPARE_LABELS[m]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}
