"use client";

import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import { cn } from "@/lib/utils";

interface DeltaBadgeProps {
  pct: number | null | undefined;
  /** 文案精度，默认 1 位小数 */
  digits?: number;
}

export function DeltaBadge({ pct, digits = 1 }: DeltaBadgeProps) {
  if (pct === null || pct === undefined) return <span className="text-xs text-muted-foreground">—</span>;
  const Icon = pct > 0 ? ArrowUp : pct < 0 ? ArrowDown : Minus;
  const color = pct > 0 ? "text-emerald-600" : pct < 0 ? "text-red-600" : "text-muted-foreground";
  return (
    <span className={cn("inline-flex items-center gap-0.5 text-xs", color)}>
      <Icon className="size-3" />
      {Math.abs(pct).toFixed(digits)}%
    </span>
  );
}
