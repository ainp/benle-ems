"use client";

import { CalendarOff, Clock, MapPin, Users } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";

export interface ScheduleItem {
  id: string;
  startTime: string;
  endTime: string;
  className: string;
  classroom?: string;
  studentCount?: number;
  status?: "upcoming" | "ongoing" | "finished";
  onClick?: () => void;
}

export interface TodayScheduleProps {
  title?: string;
  items: ScheduleItem[];
  emptyText?: string;
  loading?: boolean;
  actionText?: string;
}

const STATUS_LABEL: Record<NonNullable<ScheduleItem["status"]>, { text: string; tone: string }> = {
  upcoming: { text: "待开始", tone: "bg-info text-info-foreground" },
  ongoing: { text: "进行中", tone: "bg-success text-success-foreground" },
  finished: { text: "已结束", tone: "bg-muted text-muted-foreground" },
};

export function TodaySchedule({ title = "今日课表", items, emptyText = "今日无课", loading, actionText = "进入" }: TodayScheduleProps) {
  return (
    <Card className={cn(loading && "animate-pulse")}>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
          <Clock className="size-4" />
          {title}
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-0">
        {items.length === 0 ? (
          <EmptyState size="sm" icon={CalendarOff} title={emptyText} />
        ) : (
          <ul className="space-y-2">
            {items.map((item) => {
              const status = item.status ? STATUS_LABEL[item.status] : null;
              return (
                <li
                  key={item.id}
                  className="flex items-center gap-3 rounded-md border p-3 hover:bg-muted/50"
                >
                  <div className="min-w-[80px] text-sm tabular">
                    <div className="font-medium">{item.startTime}</div>
                    <div className="text-xs text-muted-foreground">{item.endTime}</div>
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{item.className}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      {item.classroom && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="size-3" />
                          {item.classroom}
                        </span>
                      )}
                      {typeof item.studentCount === "number" && (
                        <span className="inline-flex items-center gap-1">
                          <Users className="size-3" />
                          {item.studentCount} 人
                        </span>
                      )}
                    </div>
                  </div>
                  {status && (
                    <Badge variant="outline" className={cn("text-[10px]", status.tone)}>
                      {status.text}
                    </Badge>
                  )}
                  {item.onClick && (
                    <Button variant="outline" size="sm" onClick={item.onClick}>
                      {actionText}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
