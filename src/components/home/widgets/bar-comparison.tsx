"use client";

import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
}

export function BarComparison({
  title,
  data,
  formatValue,
  height = 260,
  loading,
  color = "hsl(var(--chart-1))",
}: BarComparisonProps) {
  const sorted = [...data].sort((a, b) => b.value - a.value);
  return (
    <Card className={cn(loading && "animate-pulse")}>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {data.length === 0 ? (
          <p className="py-12 text-center text-sm text-muted-foreground">暂无数据</p>
        ) : (
          <ResponsiveContainer width="100%" height={height}>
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
        )}
      </CardContent>
    </Card>
  );
}
