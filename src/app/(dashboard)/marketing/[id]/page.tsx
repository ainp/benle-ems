"use client";

import { useEffect, useState, use } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Separator } from "@/components/ui/separator";
import { ArrowLeft, Phone, MessageSquare, MapPin } from "lucide-react";
import { format } from "date-fns";
import { FollowUpList } from "./follow-up-list";
import { DepartedUserCell } from "@/components/departed-user-cell";
import { getChannelLabel } from "../lead-form-fields";
import { useRoleName } from "@/hooks/use-role-names";
import { VisitList } from "./visit-list";

interface LeadDetail {
  id: string;
  followUpProgress: number;
  intention: number;
  channel: string | null;
  channelDetail: string | null;
  remark: string | null;
  createdAt: string;
  student: {
    id: string;
    name: string;
    mobile: string | null;
    gender: number | null;
    birthday: string | null;
  };
  campus: { id: string; name: string };
  salesUser: {
    id: string;
    nickname: string;
    status?: number;
    deletedAt?: string | null;
    successor?: { id: string; nickname: string } | null;
  } | null;
  telemarketingUser: { id: string; nickname: string } | null;
  marketerUser: { id: string; nickname: string } | null;
}

const PROGRESS_LABELS: Record<number, string> = {
  0: "未跟进", 1: "首咨新增", 2: "跟进中", 3: "已约访",
  4: "已到访", 5: "已成交", 6: "无效线索", 7: "流失",
};

export default function LeadDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const salesRoleName = useRoleName("sales");
  const [lead, setLead] = useState<LeadDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    async function load() {
      try {
        const res = await fetch(`/api/leads/${id}`);
        const json = await res.json();
        if (res.status === 200 && json.success) {
          setLead(json.data);
          setLoadError(null);
        } else if (res.status === 404) {
          setLead(null);
          setLoadError(null);
        } else {
          setLoadError(json.error?.message || `加载失败 (HTTP ${res.status})`);
        }
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : "网络错误");
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [id]);

  if (loading) {
    return <div className="flex h-[50vh] items-center justify-center text-muted-foreground">加载中...</div>;
  }

  if (loadError) {
    return <div className="flex h-[50vh] items-center justify-center text-destructive">加载失败：{loadError}</div>;
  }

  if (!lead) {
    return <div className="flex h-[50vh] items-center justify-center text-muted-foreground">线索不存在</div>;
  }

  return (
    <div className="space-y-6">
      {/* 顶栏 */}
      <div className="flex items-center gap-4">
        <Button variant="ghost" size="icon" onClick={() => router.back()}>
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div>
          <h1 className="text-2xl font-semibold">{lead.student.name}</h1>
          <p className="text-sm text-muted-foreground">
            {lead.campus.name} · {PROGRESS_LABELS[lead.followUpProgress] || "未跟进"}
          </p>
        </div>
      </div>

      {/* 基本信息卡片 */}
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">学生信息</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <InfoRow label="姓名" value={lead.student.name} />
            <InfoRow label="电话" value={lead.student.mobile || "-"} />
            <InfoRow label="性别" value={lead.student.gender === 1 ? "男" : lead.student.gender === 2 ? "女" : "-"} />
            <InfoRow label="生日" value={lead.student.birthday ? format(new Date(lead.student.birthday), "yyyy-MM-dd") : "-"} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">线索信息</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <InfoRow label="跟进阶段">
              <Badge variant="secondary">{PROGRESS_LABELS[lead.followUpProgress] || "未跟进"}</Badge>
            </InfoRow>
            <InfoRow label="意向度" value={lead.intention ? "★".repeat(lead.intention) + "☆".repeat(5 - lead.intention) : "-"} />
            <InfoRow label="来源渠道" value={getChannelLabel(lead.channel)} />
            <InfoRow label="细分渠道" value={lead.channelDetail || "-"} />
            <InfoRow label={salesRoleName}>
              <DepartedUserCell user={lead.salesUser} />
            </InfoRow>
            <InfoRow label="创建时间" value={format(new Date(lead.createdAt), "yyyy-MM-dd HH:mm")} />
            {lead.remark && <InfoRow label="备注" value={lead.remark} />}
          </CardContent>
        </Card>
      </div>

      <Separator />

      {/* 沟通记录 / 到访记录 Tab */}
      <Tabs defaultValue="follow-ups">
        <TabsList>
          <TabsTrigger value="follow-ups" className="gap-1.5">
            <MessageSquare className="h-4 w-4" />
            沟通记录
          </TabsTrigger>
          <TabsTrigger value="visits" className="gap-1.5">
            <MapPin className="h-4 w-4" />
            到访记录
          </TabsTrigger>
        </TabsList>
        <TabsContent value="follow-ups">
          <FollowUpList
            leadId={lead.id}
            studentId={lead.student.id}
            campusId={lead.campus.id}
          />
        </TabsContent>
        <TabsContent value="visits">
          <VisitList
            leadId={lead.id}
            studentId={lead.student.id}
            campusId={lead.campus.id}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function InfoRow({
  label,
  value,
  children,
}: {
  label: string;
  value?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground">{label}</span>
      {children || <span>{value}</span>}
    </div>
  );
}
