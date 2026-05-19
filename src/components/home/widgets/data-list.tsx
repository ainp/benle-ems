"use client";

import { ChevronRight } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export interface DataListItem {
  id: string;
  primary: string;
  secondary?: string;
  trailing?: string;
  badge?: { label: string; tone?: "default" | "warning" | "danger" | "success" };
  onClick?: () => void;
}

export interface DataListProps {
  title: string;
  items: DataListItem[];
  emptyText?: string;
  loading?: boolean;
  moreText?: string;
  onMore?: () => void;
  maxRows?: number;
}

const BADGE_VARIANT: Record<NonNullable<DataListItem["badge"]>["tone"] & string, string> = {
  default: "bg-muted text-foreground",
  warning: "bg-amber-100 text-amber-800",
  danger: "bg-red-100 text-red-800",
  success: "bg-emerald-100 text-emerald-800",
};

export function DataList({ title, items, emptyText = "暂无数据", loading, moreText, onMore, maxRows = 6 }: DataListProps) {
  const visible = items.slice(0, maxRows);
  return (
    <Card className={cn(loading && "animate-pulse")}>
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <CardTitle className="text-sm font-medium text-muted-foreground">{title}</CardTitle>
        {moreText && onMore && (
          <Button variant="ghost" size="sm" onClick={onMore} className="h-7 gap-1 text-xs text-muted-foreground">
            {moreText}
            <ChevronRight className="size-3" />
          </Button>
        )}
      </CardHeader>
      <CardContent className="pt-0">
        {visible.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{emptyText}</p>
        ) : (
          <ul className="divide-y">
            {visible.map((item) => (
              <li
                key={item.id}
                onClick={item.onClick}
                className={cn(
                  "flex items-center gap-3 py-2.5",
                  item.onClick && "cursor-pointer hover:bg-muted/50 -mx-2 px-2 rounded-sm",
                )}
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{item.primary}</p>
                  {item.secondary && <p className="truncate text-xs text-muted-foreground">{item.secondary}</p>}
                </div>
                {item.badge && (
                  <Badge variant="outline" className={cn("text-[10px]", BADGE_VARIANT[item.badge.tone ?? "default"])}>
                    {item.badge.label}
                  </Badge>
                )}
                {item.trailing && <span className="text-xs text-muted-foreground tabular-nums">{item.trailing}</span>}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
