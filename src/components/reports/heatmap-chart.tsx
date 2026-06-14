"use client";

import { CalendarRange } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";
import type { HeatmapChartProps } from "./types";

/**
 * GitHub 风格的日历热力图：每个 cell = 一天，颜色深浅按 value 分位。
 * 用于"出勤热力图"（教师视角）。
 *
 * 注：色阶用 inline style 的 hsl 字符串，不用 Tailwind 动态 arbitrary 类
 *（运行时拼接的 `bg-[hsl(...)]` 无法被 Tailwind 静态扫描到，会丢失样式）。
 */
const EMPTY_TONE = "hsl(210 40% 96%)"; // 无数据：浅灰（对齐 muted）
const SCALE = [
  "hsl(168 50% 86%)", // 0~25%   极浅青绿
  "hsl(170 52% 68%)", // 25~50%  浅青绿
  "hsl(170 57% 50%)", // 50~75%  中青绿
  "hsl(172 60% 36%)", // 75~100% 深青绿
];

export function HeatmapChart({ title, data, loading }: HeatmapChartProps) {
  const sorted = [...data].sort((a, b) => a.date.localeCompare(b.date));
  const max = Math.max(1, ...sorted.map((d) => d.value));

  const tone = (v: number): string => {
    if (v <= 0) return EMPTY_TONE;
    const ratio = v / max;
    if (ratio < 0.25) return SCALE[0];
    if (ratio < 0.5) return SCALE[1];
    if (ratio < 0.75) return SCALE[2];
    return SCALE[3];
  };

  return (
    <Card>
      {title && (
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium">{title}</CardTitle>
        </CardHeader>
      )}
      <CardContent className={cn(loading && "animate-pulse opacity-50")}>
        {sorted.length === 0 ? (
          <EmptyState size="sm" icon={CalendarRange} title="暂无数据" />
        ) : (
          <div className="grid grid-flow-col grid-rows-7 gap-0.5">
            {sorted.map((cell) => (
              <div
                key={cell.date}
                className="size-3 rounded-sm"
                style={{ backgroundColor: tone(cell.value) }}
                title={`${cell.date}: ${cell.value}`}
              />
            ))}
          </div>
        )}
        <div className="mt-3 flex items-center gap-1 text-xs text-muted-foreground">
          <span>少</span>
          <div className="size-3 rounded-sm" style={{ backgroundColor: EMPTY_TONE }} />
          {SCALE.map((c) => (
            <div key={c} className="size-3 rounded-sm" style={{ backgroundColor: c }} />
          ))}
          <span>多</span>
        </div>
      </CardContent>
    </Card>
  );
}
