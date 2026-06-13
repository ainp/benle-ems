"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { HeatmapChartProps } from "./types";

/**
 * GitHub 风格的日历热力图：每个 cell = 一天，颜色深浅按 value 分位。
 * 用于"出勤热力图"（教师视角）。
 */
export function HeatmapChart({ title, data, loading }: HeatmapChartProps) {
  const sorted = [...data].sort((a, b) => a.date.localeCompare(b.date));
  const max = Math.max(1, ...sorted.map((d) => d.value));

  const tone = (v: number): string => {
    if (v <= 0) return "bg-muted";
    const ratio = v / max;
    if (ratio < 0.25) return "bg-brand-200";
    if (ratio < 0.5) return "bg-brand-400";
    if (ratio < 0.75) return "bg-brand-600";
    return "bg-brand-800";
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
          <p className="text-center text-sm text-muted-foreground py-4">暂无数据</p>
        ) : (
          <div className="grid grid-flow-col grid-rows-7 gap-0.5">
            {sorted.map((cell) => (
              <div
                key={cell.date}
                className={cn("size-3 rounded-sm", tone(cell.value))}
                title={`${cell.date}: ${cell.value}`}
              />
            ))}
          </div>
        )}
        <div className="mt-3 flex items-center gap-1 text-xs text-muted-foreground">
          <span>少</span>
          <div className="size-3 rounded-sm bg-muted" />
          <div className="size-3 rounded-sm bg-brand-200" />
          <div className="size-3 rounded-sm bg-brand-400" />
          <div className="size-3 rounded-sm bg-brand-600" />
          <div className="size-3 rounded-sm bg-brand-800" />
          <span>多</span>
        </div>
      </CardContent>
    </Card>
  );
}
