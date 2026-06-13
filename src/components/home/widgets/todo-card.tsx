"use client";

import { ArrowRight } from "lucide-react";
import type * as React from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface TodoCardProps {
  label: string;
  count: number;
  hint?: string;
  icon?: React.ComponentType<{ className?: string }>;
  cta?: string;
  onClick?: () => void;
  tone?: "default" | "warning" | "danger" | "success";
  loading?: boolean;
}

const TONE_BG: Record<NonNullable<TodoCardProps["tone"]>, string> = {
  default: "bg-muted",
  warning: "bg-warning text-warning-foreground",
  danger: "bg-destructive/10 text-destructive",
  success: "bg-success text-success-foreground",
};

const TONE_TEXT: Record<NonNullable<TodoCardProps["tone"]>, string> = {
  default: "text-foreground",
  warning: "text-warning-foreground",
  danger: "text-destructive",
  success: "text-success-foreground",
};

export function TodoCard({ label, count, hint, icon: Icon, cta, onClick, tone = "default", loading }: TodoCardProps) {
  const showAlert = count > 0 && tone !== "default" && tone !== "success";
  return (
    <Card className={cn("transition-shadow", onClick && "cursor-pointer hover:shadow-md", loading && "animate-pulse")}>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          {Icon && (
            <span className={cn("flex size-6 items-center justify-center rounded-md", showAlert ? TONE_BG[tone] : "bg-muted")}>
              <Icon className="size-3.5" />
            </span>
          )}
          {label}
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="flex items-end justify-between">
          <div>
            <div className={cn("text-3xl font-semibold tabular-nums", showAlert && TONE_TEXT[tone])}>
              {loading ? "—" : count}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{hint ?? (count > 0 ? "请尽快处理" : "暂无待办")}</p>
          </div>
          {cta && (
            <Button variant="outline" size="sm" onClick={onClick} className="gap-1">
              {cta}
              <ArrowRight className="size-3" />
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
