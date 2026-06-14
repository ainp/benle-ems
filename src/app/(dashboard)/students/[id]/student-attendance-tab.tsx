"use client";
import { ClipboardCheck } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";

import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";

import { type StudentDetail, ATTENDANCE_STATUS } from "./student-detail-types";

interface Props {
  attendances: StudentDetail["attendances"];
}

export function StudentAttendanceTab({ attendances }: Props) {
  if (attendances.length === 0) {
    return <EmptyState size="sm" icon={ClipboardCheck} title="暂无考勤记录" />;
  }

  return (
    <div className="space-y-2">
      {attendances.map((att) => (
        <Card key={att.id}>
          <CardContent className="p-4 flex items-center justify-between text-sm">
            <div>
              <span className="font-medium">{att.schedule.class.name}</span>
              <p className="text-xs text-muted-foreground">
                {new Date(att.schedule.scheduleDate).toLocaleDateString("sv-SE", { timeZone: "UTC" })}{" "}
                {att.schedule.startTime}-{att.schedule.endTime}
              </p>
            </div>
            <div className="text-right">
              <Badge variant={att.status <= 2 ? "default" : "outline"}>
                {ATTENDANCE_STATUS[att.status] || "未知"}
              </Badge>
              {att.deduct > 0 && (
                <p className="text-xs text-muted-foreground mt-1">扣 {att.deduct} 课时</p>
              )}
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
