"use client";

import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export interface PieSlice {
  name: string;
  value: number;
  color?: string;
}

export interface PieDistributionProps {
  title: string;
  data: PieSlice[];
  formatValue?: (v: number) => string;
  height?: number;
  loading?: boolean;
}

// 品牌化图表配色（跟随 light/dark token：sage 主 + 黄 + teal/橙呼应）
const DEFAULT_COLORS = [
  "var(--color-chart-1)",
  "var(--color-chart-2)",
  "var(--color-chart-3)",
  "var(--color-chart-4)",
  "var(--color-chart-5)",
];

export function PieDistribution({ title, data, formatValue, height = 220, loading }: PieDistributionProps) {
  const total = data.reduce((sum, d) => sum + d.value, 0);
  return (
    <Card className={cn(loading && "animate-pulse")}>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_auto]">
          <ResponsiveContainer width="100%" height={height}>
            <PieChart>
              <Pie data={data} dataKey="value" innerRadius={height * 0.22} outerRadius={height * 0.4} stroke="none">
                {data.map((entry, idx) => (
                  <Cell key={entry.name} fill={entry.color ?? DEFAULT_COLORS[idx % DEFAULT_COLORS.length]} />
                ))}
              </Pie>
              <Tooltip
                contentStyle={{ fontSize: 12, borderRadius: 6, border: "1px solid hsl(var(--border))" }}
                formatter={(v) => {
                  const num = typeof v === "number" ? v : Number(v);
                  return formatValue ? formatValue(num) : num.toLocaleString();
                }}
              />
            </PieChart>
          </ResponsiveContainer>
          <ul className="flex flex-col justify-center gap-2 text-xs">
            {data.map((entry, idx) => {
              const pct = total > 0 ? (entry.value / total) * 100 : 0;
              return (
                <li key={entry.name} className="flex items-center gap-2">
                  <span
                    className="inline-block size-2.5 rounded-sm"
                    style={{ background: entry.color ?? DEFAULT_COLORS[idx % DEFAULT_COLORS.length] }}
                  />
                  <span className="text-muted-foreground">{entry.name}</span>
                  <span className="ml-auto tabular-nums font-medium">
                    {formatValue ? formatValue(entry.value) : entry.value.toLocaleString()}
                  </span>
                  <span className="text-muted-foreground tabular-nums">{pct.toFixed(0)}%</span>
                </li>
              );
            })}
          </ul>
        </div>
      </CardContent>
    </Card>
  );
}
