"use client";

import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { formatMoney } from "@/lib/money";
import { InfoRow } from "./info-row";
import type { StudentDetail } from "./types";

// 课时余额 Tab：按课程展示课时与学费信息
export function TabClassHours({ classHours }: { classHours: StudentDetail["classHours"] }) {
  if (classHours.length === 0) {
    return <p className="py-8 text-center text-muted-foreground">暂无课时记录</p>;
  }

  return (
    <div className="grid gap-3 md:grid-cols-2">
      {classHours.map((ch) => (
        <Card key={ch.id}>
          <CardContent className="p-4 space-y-2 text-sm">
            <div className="flex items-center justify-between">
              <span className="font-medium">{ch.course?.name || ch.rootCategory?.name || "未知课程"}</span>
              <Badge variant="secondary">{ch.seasonTag || "-"}</Badge>
            </div>
            <Separator />
            <InfoRow label="总课时" value={`${ch.period} 节`} />
            <InfoRow label="剩余课时" value={`${ch.periodRemains} 节`} />
            <InfoRow label="总学费" value={formatMoney(ch.tuition)} />
            <InfoRow label="剩余学费" value={formatMoney(ch.tuitionRemains)} />
            <InfoRow label="单价" value={formatMoney(ch.unitPrice)} />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
