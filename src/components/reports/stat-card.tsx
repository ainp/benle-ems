"use client";

import { ArrowDown, ArrowRight, ArrowUp } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { StatCardProps } from "./types";

export function StatCard({ label, value, unit, hint, trend, icon: Icon, loading, onClick }: StatCardProps) {
  const trendColor =
    trend?.kind === "up" ? "text-emerald-600" : trend?.kind === "down" ? "text-red-600" : "text-muted-foreground";
  const TrendIcon = trend?.kind === "up" ? ArrowUp : trend?.kind === "down" ? ArrowDown : ArrowRight;

  return (
    <Card
      className={cn(
        "transition-shadow",
        onClick && "cursor-pointer hover:shadow-md",
        loading && "animate-pulse",
      )}
      onClick={onClick}
    >
      <CardContent className="flex items-start gap-3 p-5">
        {Icon && (
          <div className="rounded-md bg-muted p-2">
            <Icon className="size-4 text-muted-foreground" />
          </div>
        )}
        <div className="flex-1 min-w-0">
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="mt-1 text-2xl font-semibold tabular leading-tight tracking-tight">
            {loading ? "—" : value}
            {unit && <span className="ml-1 text-base font-normal text-muted-foreground">{unit}</span>}
          </p>
          {(hint || trend) && (
            <div className="mt-1 flex items-center gap-2 text-xs">
              {trend && (
                <span className={cn("inline-flex items-center gap-0.5", trendColor)}>
                  <TrendIcon className="size-3" />
                  {Math.abs(trend.pct).toFixed(1)}%
                </span>
              )}
              {hint && <span className="text-muted-foreground">{hint}</span>}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
