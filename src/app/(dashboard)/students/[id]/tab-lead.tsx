"use client";

import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { InfoRow } from "./info-row";
import type { StudentDetail } from "./types";
import { getChannelLabel } from "@/app/(dashboard)/marketing/lead-form-fields";
import { useRoleName } from "@/hooks/use-role-names";

// 线索 Tab：线索信息与跟进概览
export function TabLead({ student }: { student: StudentDetail }) {
  const router = useRouter();
  const salesRoleName = useRoleName("sales");

  if (!student.lead) {
    return <p className="py-8 text-center text-muted-foreground">暂无关联线索</p>;
  }

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">线索信息</CardTitle></CardHeader>
      <CardContent className="space-y-3 text-sm">
        <InfoRow label={salesRoleName} value={student.lead.salesUser?.nickname || "-"} />
        <InfoRow label="来源渠道" value={getChannelLabel(student.lead.channel)} />
        <InfoRow label="沟通次数" value={String(student.lead.followUps.length)} />
        <InfoRow label="到访次数" value={String(student.lead.visits.length)} />
        <Button variant="outline" size="sm" onClick={() => router.push(`/marketing/${student.lead!.id}`)}>
          查看线索详情
        </Button>
      </CardContent>
    </Card>
  );
}
