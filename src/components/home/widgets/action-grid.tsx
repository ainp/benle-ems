"use client";

import type * as React from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

export interface ActionItem {
  label: string;
  icon?: React.ComponentType<{ className?: string }>;
  onClick: () => void;
  hint?: string;
}

export interface ActionGridProps {
  title?: string;
  items: ActionItem[];
  columns?: number;
}

export function ActionGrid({ title, items, columns = 4 }: ActionGridProps) {
  return (
    <Card>
      {title && (
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium text-muted-foreground">{title}</CardTitle>
        </CardHeader>
      )}
      <CardContent>
        <div
          className="grid gap-3"
          style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
        >
          {items.map((item) => (
            <Button
              key={item.label}
              variant="outline"
              onClick={item.onClick}
              className="flex h-auto flex-col items-center gap-2 py-4"
            >
              {item.icon && <item.icon className="size-5" />}
              <span className="text-sm font-medium">{item.label}</span>
              {item.hint && <span className="text-xs text-muted-foreground">{item.hint}</span>}
            </Button>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}
