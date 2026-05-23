"use client";

/**
 * 加盟商详情页（M2.3 B 方案重构）— 4 tab 布局
 *
 * 路径：/admin/franchise/organizations/[id]
 * 权限：franchise:read（API 层守卫）
 *
 * 5 tab：
 *   - basic        基本信息（M2.3 阶段 3）
 *   - members      成员管理（M2.3 阶段 4 — UserOrganization）
 *   - campuses     校区分配（M2.3 阶段 5 — Campus.organizationId 重派）
 *   - agreements   加盟协议（M2.4 阶段 6 — FranchiseAgreement + 七牛 PDF）
 *   - data-export  数据移交（M4 阶段 5 — DataExportJob 列表 + 手动入队 + 下载）
 */

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ChevronLeft } from "lucide-react";
import { BasicInfoTab } from "./basic-info-tab";
import { MembersTab } from "./members-tab";
import { CampusesTab } from "./campuses-tab";
import { AgreementsTab } from "./agreements-tab";
import { DataExportTab } from "./data-export-tab";
import type { OrganizationRow } from "../_components/organization-form-dialog";

export default function OrganizationDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = params.id;
  const [org, setOrg] = useState<OrganizationRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState("basic");

  const loadOrg = useCallback(() => {
    setLoading(true);
    fetch(`/api/organizations/${id}`)
      .then((r) => r.json())
      .then((json) => {
        if (json.success) setOrg(json.data);
        else if (json.code === "NOT_FOUND") router.push("/admin/franchise/organizations");
      })
      .finally(() => setLoading(false));
  }, [id, router]);

  useEffect(() => { loadOrg(); }, [loadOrg]);

  if (loading) return <p className="text-center text-muted-foreground py-12">加载中...</p>;
  if (!org) return <p className="text-center text-muted-foreground py-12">加盟商不存在</p>;

  const isHQ = org.code === "HQ";

  return (
    <div className="h-full flex flex-col gap-4 p-6">
      <div className="shrink-0 flex items-center gap-3">
        <Link href="/admin/franchise/organizations">
          <Button variant="ghost" size="sm">
            <ChevronLeft className="h-4 w-4 mr-1" />
            返回列表
          </Button>
        </Link>
        <div className="flex-1">
          <h1 className="text-2xl font-semibold flex items-center gap-3">
            {org.name}
            <Badge variant={org.type === "direct" ? "default" : "secondary"}>
              {org.type === "direct" ? "直营总部" : "加盟商"}
            </Badge>
            <Badge variant={org.status === 1 ? "default" : "outline"}>
              {org.status === 1 ? "活跃" : "停用"}
            </Badge>
          </h1>
          <p className="text-xs text-muted-foreground mt-1">
            <span className="font-mono">{org.code}</span>
            {org.shortName ? ` · ${org.shortName}` : ""}
            {org.brandName ? ` · 品牌：${org.brandName}` : ""}
          </p>
        </div>
      </div>

      <Tabs value={tab} onValueChange={setTab} className="flex-1 min-h-0 flex flex-col gap-4">
        <TabsList className="shrink-0 self-start">
          <TabsTrigger value="basic">基本信息</TabsTrigger>
          <TabsTrigger value="members">成员管理</TabsTrigger>
          <TabsTrigger value="campuses" disabled={isHQ}>
            校区分配{isHQ ? "（HQ 仅可在此查看不可重派）" : ""}
          </TabsTrigger>
          <TabsTrigger value="agreements" disabled={isHQ}>
            加盟协议{isHQ ? "（仅加盟商）" : ""}
          </TabsTrigger>
          <TabsTrigger value="data-export" disabled={isHQ}>
            数据移交{isHQ ? "（仅加盟商）" : ""}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="basic" className="flex-1 min-h-0">
          <BasicInfoTab org={org} onUpdated={loadOrg} />
        </TabsContent>
        <TabsContent value="members" className="flex-1 min-h-0">
          <MembersTab orgId={org.id} orgType={org.type} />
        </TabsContent>
        <TabsContent value="campuses" className="flex-1 min-h-0">
          <CampusesTab orgId={org.id} orgName={org.name} isHQ={isHQ} />
        </TabsContent>
        <TabsContent value="agreements" className="flex-1 min-h-0">
          <AgreementsTab orgId={org.id} isHQ={isHQ} />
        </TabsContent>
        <TabsContent value="data-export" className="flex-1 min-h-0">
          <DataExportTab orgId={org.id} orgStatus={org.status} isHQ={isHQ} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
