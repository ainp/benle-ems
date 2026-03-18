"use client";

import { Card, CardContent } from "@/components/ui/card";
import { Award } from "lucide-react";
import { format } from "date-fns";
import type { StudentDetail } from "./types";

// 勋章 Tab：勋章记录展示
export function TabBadges({ badgeRecords }: { badgeRecords: StudentDetail["badgeRecords"] }) {
  if (badgeRecords.length === 0) {
    return <p className="py-8 text-center text-muted-foreground">暂无勋章记录</p>;
  }

  return (
    <div className="grid gap-3 md:grid-cols-3">
      {badgeRecords.map((badge) => (
        <Card key={badge.id}>
          <CardContent className="p-4 text-sm">
            <div className="flex items-center gap-2">
              <Award className="h-5 w-5 text-amber-500" />
              <span className="font-medium">{badge.name}</span>
            </div>
            {badge.categoryName && (
              <p className="mt-1 text-xs text-muted-foreground">{badge.categoryName}</p>
            )}
            {badge.description && (
              <p className="mt-1 text-xs">{badge.description}</p>
            )}
            <p className="mt-2 text-xs text-muted-foreground">
              {format(new Date(badge.createdAt), "yyyy-MM-dd")}
            </p>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
