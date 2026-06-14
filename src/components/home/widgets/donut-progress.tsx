"use client";

import { Cell, Pie, PieChart, ResponsiveContainer } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export interface DonutProgressProps {
  title: string;
  value: number;
  target: number;
  unit?: string;
  formatValue?: (v: number) => string;
  size?: number;
  loading?: boolean;
  hint?: string;
}

export function DonutProgress({
  title,
  value,
  target,
  unit,
  formatValue,
  size = 160,
  loading,
  hint,
}: DonutProgressProps) {
  const safeTarget = target > 0 ? target : 1;
  const pct = Math.max(0, Math.min(100, (value / safeTarget) * 100));
  const data = [
    { name: "achieved", value: pct },
    { name: "remain", value: 100 - pct },
  ];
  const display = formatValue ? formatValue(value) : value.toLocaleString();
  const targetDisplay = formatValue ? formatValue(target) : target.toLocaleString();

  return (
    <Card className={cn(loading && "animate-pulse")}>
      <CardHeader className="pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">{title}</CardTitle>
      </CardHeader>
      <CardContent className="flex items-center gap-6">
        <div className="relative" style={{ width: size, height: size }}>
          <ResponsiveContainer width="100%" height="100%">
            <PieChart>
              <Pie
                data={data}
                innerRadius={size * 0.32}
                outerRadius={size * 0.45}
                startAngle={90}
                endAngle={-270}
                dataKey="value"
                stroke="none"
              >
                <Cell fill="hsl(var(--chart-1))" />
                <Cell fill="hsl(var(--muted))" />
              </Pie>
            </PieChart>
          </ResponsiveContainer>
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-3xl font-semibold tabular leading-none tracking-tight">{pct.toFixed(0)}%</span>
            <span className="text-xs text-muted-foreground">达成率</span>
          </div>
        </div>
        <div className="space-y-2 text-sm">
          <div>
            <span className="text-muted-foreground">已签：</span>
            <span className="font-medium tabular">{display}</span>
            {unit && <span className="ml-1 text-muted-foreground">{unit}</span>}
          </div>
          <div>
            <span className="text-muted-foreground">目标：</span>
            <span className="font-medium tabular">{targetDisplay}</span>
            {unit && <span className="ml-1 text-muted-foreground">{unit}</span>}
          </div>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
      </CardContent>
    </Card>
  );
}
