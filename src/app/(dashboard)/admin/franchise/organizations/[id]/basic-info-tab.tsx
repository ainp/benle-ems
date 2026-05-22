"use client";

/**
 * 基本信息 tab — 详情卡 + 编辑按钮（M2.3 阶段 3）
 *
 * 字段分 4 段：业务标识 / 法人财税 / 联系信息 / 加盟期限
 * 编辑统一走现有 OrganizationFormDialog（code/type 不可改在 schema 已守卫）
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Pencil } from "lucide-react";
import {
  OrganizationFormDialog,
  type OrganizationRow,
} from "../_components/organization-form-dialog";

interface Props {
  org: OrganizationRow;
  onUpdated: () => void;
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex gap-3 py-2 border-b last:border-b-0">
      <div className="w-32 shrink-0 text-sm text-muted-foreground">{label}</div>
      <div className="flex-1 text-sm">{value || <span className="text-muted-foreground">—</span>}</div>
    </div>
  );
}

export function BasicInfoTab({ org, onUpdated }: Props) {
  const [editing, setEditing] = useState(false);
  const isHQ = org.code === "HQ";

  return (
    <div className="h-full overflow-y-auto" style={{ maxHeight: "calc(100vh - 280px)" }}>
      <div className="flex justify-end mb-4">
        <Button
          variant="outline"
          size="sm"
          onClick={() => setEditing(true)}
          disabled={isHQ}
          title={isHQ ? "HQ 总部信息不可编辑" : "编辑加盟商信息"}
        >
          <Pencil className="h-4 w-4 mr-1" />
          编辑
        </Button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">业务标识</CardTitle>
          </CardHeader>
          <CardContent>
            <Row label="编号" value={<span className="font-mono">{org.code}</span>} />
            <Row label="名称" value={org.name} />
            <Row label="简称" value={org.shortName} />
            <Row label="品牌名" value={org.brandName} />
            <Row label="类型" value={org.type === "direct" ? "直营总部" : "加盟商"} />
            <Row label="状态" value={org.status === 1 ? "活跃" : "停用"} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">法人 / 财税</CardTitle>
          </CardHeader>
          <CardContent>
            <Row label="法人主体名称" value={org.legalEntityName} />
            <Row label="法定代表人" value={org.legalRepName} />
            <Row label="税号" value={<span className="font-mono">{org.taxId}</span>} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">联系信息</CardTitle>
          </CardHeader>
          <CardContent>
            <Row label="联系人" value={org.contactName} />
            <Row label="联系电话" value={org.contactMobile} />
            <Row label="联系邮箱" value={org.contactEmail} />
            <Row label="通讯地址" value={org.address} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">加盟期限</CardTitle>
          </CardHeader>
          <CardContent>
            <Row
              label="加盟开始日"
              value={org.joinedAt ? new Date(org.joinedAt).toISOString().slice(0, 10) : null}
            />
            <Row
              label="加盟到期日"
              value={org.expiresAt ? new Date(org.expiresAt).toISOString().slice(0, 10) : null}
            />
            <Row label="BD 对接人" value={org.bdManager?.nickname} />
            <Row label="校区数" value={String(org._count?.campuses ?? 0)} />
            <Row label="关联用户" value={String(org._count?.users ?? 0)} />
          </CardContent>
        </Card>
      </div>

      <OrganizationFormDialog
        open={editing}
        onOpenChange={setEditing}
        org={org}
        onSuccess={() => {
          setEditing(false);
          onUpdated();
        }}
      />
    </div>
  );
}
