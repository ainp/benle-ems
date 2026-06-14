"use client";

import { Filter } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";
import type { FunnelChartProps } from "./types";

/**
 * 横向阶梯漏斗：每行宽度按 value/max 缩放，可显示阶段间转化率。
 * 不依赖 recharts FunnelChart 避免标签布局陷阱，纯 CSS 即可表达。
 */
export function FunnelChart({ title, data, showRate, loading }: FunnelChartProps) {
  const max = Math.max(1, ...data.map((d) => d.value));

  return (
    <Card>
      {title && (
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium">{title}</CardTitle>
        </CardHeader>
      )}
      <CardContent className={cn("space-y-2", loading && "animate-pulse opacity-50")}>
        {data.length === 0 && <EmptyState size="sm" icon={Filter} title="暂无数据" />}
        {data.map((stage, i) => {
          const widthPct = (stage.value / max) * 100;
          const prev = i > 0 ? data[i - 1] : null;
          const rate = prev && prev.value > 0 ? (stage.value / prev.value) * 100 : null;
          return (
            <div key={stage.label} className="flex items-center gap-3 text-sm">
              <div className="w-24 shrink-0 text-right text-muted-foreground">{stage.label}</div>
              <div className="flex-1 h-7 rounded bg-muted relative overflow-hidden">
                <div
                  className="absolute inset-y-0 left-0 bg-chart-1 transition-all"
                  style={{ width: `${widthPct}%` }}
                />
                <div className="absolute inset-0 flex items-center px-2 text-xs font-medium tabular">
                  {stage.value.toLocaleString()}
                </div>
              </div>
              {showRate && rate !== null && (
                <div className="w-16 text-xs text-muted-foreground tabular">
                  {rate.toFixed(1)}%
                </div>
              )}
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
