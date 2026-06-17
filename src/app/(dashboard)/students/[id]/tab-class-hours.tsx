"use client";

import { useState } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Button } from "@/components/ui/button";
import { RotateCcw, Clock } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { formatMoney } from "@/lib/money";
import { InfoRow } from "./info-row";
import type { StudentDetail } from "./types";
import { ClassHourRefundDialog } from "./class-hour-refund-dialog";

type ClassHour = StudentDetail["classHours"][number];

const ACCOUNT_LABEL: Record<string, string> = { regular: "正规课", holiday: "假期课" };

type CourseSummary = {
  courseId: string | null;
  courseName: string;
  accountType: string | null;
  totalPeriod: number;
  totalRemains: number;
  totalTuition: number;
  totalTuitionRemains: number;
  recordCount: number;
};

// 现行体系按「品类 × 账户类型」聚合(正规课/假期课);历史课程按 course 聚合(原逻辑)
function summarize(classHours: ClassHour[]): CourseSummary[] {
  const map = new Map<string, CourseSummary>();
  for (const ch of classHours) {
    const isDual = !!ch.accountType;
    const key = isDual
      ? `${ch.rootCategory?.id ?? "cat"}|${ch.accountType}`
      : ch.course?.id || ch.rootCategory?.id || "unknown";
    const name = isDual
      ? `${ch.rootCategory?.name ?? "戏剧课程"} · ${ACCOUNT_LABEL[ch.accountType!] ?? ch.accountType}`
      : ch.course?.name || ch.rootCategory?.name || "未知课程";
    const cur = map.get(key) ?? {
      // 现行账户跨 course 池化,退课走订单按期退(不给 courseId → 不显示 FIFO 退课按钮)
      courseId: isDual ? null : ch.course?.id ?? null,
      courseName: name,
      accountType: ch.accountType ?? null,
      totalPeriod: 0,
      totalRemains: 0,
      totalTuition: 0,
      totalTuitionRemains: 0,
      recordCount: 0,
    };
    cur.totalPeriod += ch.period;
    cur.totalRemains += ch.periodRemains;
    cur.totalTuition += ch.tuition;
    cur.totalTuitionRemains += ch.tuitionRemains;
    cur.recordCount += 1;
    map.set(key, cur);
  }
  return Array.from(map.values());
}

export function TabClassHours({
  studentId,
  classHours,
  onRefresh,
}: {
  studentId: string;
  classHours: StudentDetail["classHours"];
  onRefresh?: () => void;
}) {
  const [refundTarget, setRefundTarget] = useState<CourseSummary | null>(null);

  if (classHours.length === 0) {
    return <EmptyState size="sm" icon={Clock} title="暂无课时记录" />;
  }

  const summaries = summarize(classHours);

  return (
    <div className="space-y-4">
      {/* 账户/课程总余额汇总卡 */}
      <Card className="border-primary/30 bg-primary/5">
        <CardContent className="p-4 space-y-2">
          <div className="text-sm font-medium text-primary">课时账户余额汇总</div>
          <Separator />
          <div className="grid gap-3 md:grid-cols-2">
            {summaries.map((s) => (
              <div key={s.courseName} className="rounded-md border bg-background p-3 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{s.courseName}</span>
                  <div className="flex items-center gap-1.5">
                    {s.accountType ? (
                      <Badge variant={s.accountType === "regular" ? "default" : "secondary"}>
                        {ACCOUNT_LABEL[s.accountType] ?? s.accountType}账户
                      </Badge>
                    ) : (
                      <Badge variant="outline">{s.recordCount} 笔订单</Badge>
                    )}
                    {/* 退课按钮仅历史课程(按 course FIFO);现行体系账户走订单按期退,不在此退 */}
                    {!s.accountType && s.courseId && s.totalRemains > 0 && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 px-2 text-xs"
                        onClick={() => setRefundTarget(s)}
                      >
                        <RotateCcw className="mr-1 h-3 w-3" />
                        退课
                      </Button>
                    )}
                  </div>
                </div>
                <div className="mt-2 grid grid-cols-2 gap-1 text-xs text-muted-foreground">
                  <div>总课时：<span className="text-foreground font-medium">{s.totalPeriod} 节</span></div>
                  <div>剩余课时：<span className="text-foreground font-medium">{s.totalRemains} 节</span></div>
                  <div>总学费：<span className="text-foreground font-medium">{formatMoney(s.totalTuition)}</span></div>
                  <div>剩余学费：<span className="text-foreground font-medium">{formatMoney(s.totalTuitionRemains)}</span></div>
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* 各订单明细 */}
      <div className="grid gap-3 md:grid-cols-2">
        {classHours.map((ch) => (
          <Card key={ch.id}>
            <CardContent className="p-4 space-y-2 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-medium">{ch.course?.name || ch.rootCategory?.name || "未知课程"}</span>
                {ch.accountType ? (
                  <Badge variant={ch.accountType === "regular" ? "default" : "secondary"}>
                    {ACCOUNT_LABEL[ch.accountType] ?? ch.accountType}
                  </Badge>
                ) : (
                  <Badge variant="secondary">{ch.seasonTag || "-"}</Badge>
                )}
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

      {refundTarget && refundTarget.courseId && (
        <ClassHourRefundDialog
          open={!!refundTarget}
          onOpenChange={(o) => { if (!o) setRefundTarget(null); }}
          studentId={studentId}
          courseId={refundTarget.courseId}
          courseName={refundTarget.courseName}
          maxPeriods={refundTarget.totalRemains}
          onSubmitted={onRefresh}
        />
      )}
    </div>
  );
}
