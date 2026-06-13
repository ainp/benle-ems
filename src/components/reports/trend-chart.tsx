"use client";

import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { TrendChartProps } from "./types";

export function TrendChart({ title, data, yLabel, compareLabel, height = 240, loading }: TrendChartProps) {
  const hasCompare = data.some((d) => d.compareValue !== undefined);

  return (
    <Card>
      {title && (
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium">{title}</CardTitle>
        </CardHeader>
      )}
      <CardContent className={loading ? "animate-pulse opacity-50" : undefined}>
        <ResponsiveContainer width="100%" height={height}>
          <AreaChart data={data} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="trend-primary" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="hsl(var(--chart-1))" stopOpacity={0.4} />
                <stop offset="95%" stopColor="hsl(var(--chart-1))" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" />
            <XAxis dataKey="date" tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" />
            <YAxis tick={{ fontSize: 11 }} stroke="hsl(var(--muted-foreground))" label={yLabel ? { value: yLabel, angle: -90, position: "insideLeft", fontSize: 11 } : undefined} />
            <Tooltip
              contentStyle={{ fontSize: 12, borderRadius: 6, border: "1px solid hsl(var(--border))" }}
              labelStyle={{ fontWeight: 600 }}
            />
            <Area type="monotone" dataKey="value" stroke="hsl(var(--chart-1))" fill="url(#trend-primary)" strokeWidth={2} />
            {hasCompare && (
              <Area
                type="monotone"
                dataKey="compareValue"
                stroke="hsl(var(--muted-foreground))"
                fill="none"
                strokeDasharray="4 4"
                strokeWidth={1.5}
                name={compareLabel ?? "对比"}
              />
            )}
          </AreaChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}
