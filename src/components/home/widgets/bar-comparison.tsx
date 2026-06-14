"use client";

import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { BarChart3 } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";

export interface BarComparisonRow {
  name: string;
  value: number;
  /** 副指标，显示在 tooltip */
  secondary?: { label: string; value: number };
}

export interface BarComparisonProps {
  title: string;
  data: BarComparisonRow[];
  formatValue?: (v: number) => string;
  height?: number;
  loading?: boolean;
  color?: string;
  /** 超过该条目数时启用卡片内纵向滚动（全部条目按固定行高渲染，靠滚动查看）。不设则用固定 height。 */
  scrollAfter?: number;
}

const PER_BAR = 32; // 滚动模式下每根固定行高（px）

export function BarComparison({
  title,
  data,
  formatValue,
  height = 260,
  loading,
  color = "hsl(var(--chart-1))",
  scrollAfter,
}: BarComparisonProps) {
  const sorted = [...data].sort((a, b) => b.value - a.value);
  const scroll = scrollAfter != null && sorted.length > scrollAfter;
  const chartHeight = scroll ? sorted.length * PER_BAR : height;
  const maxHeight = scroll ? scrollAfter * PER_BAR + 16 : undefined; // 可视约 scrollAfter 根高
  return (
    <Card className={cn(loading && "animate-pulse")}>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {data.length === 0 ? (
          <EmptyState size="sm" icon={BarChart3} title="暂无数据" />
        ) : (
          <div style={scroll ? { maxHeight, overflowY: "auto" } : undefined}>
          <ResponsiveContainer width="100%" height={chartHeight}>
            <BarChart data={sorted} layout="vertical" margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" horizontal={false} />
              <XAxis type="number" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
              <YAxis type="category" dataKey="name" width={100} tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
              <Tooltip
                contentStyle={{ fontSize: 12, borderRadius: 6, border: "1px solid hsl(var(--border))" }}
                formatter={(v) => {
                  const num = typeof v === "number" ? v : Number(v);
                  return formatValue ? formatValue(num) : num.toLocaleString();
                }}
                labelStyle={{ fontWeight: 600 }}
              />
              <Bar dataKey="value" fill={color} radius={[0, 4, 4, 0]}>
                {sorted.map((entry) => (
                  <Cell key={entry.name} fill={color} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
