"use client";

import { useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { FranchiseOrganizationsSubTab } from "./franchise-organizations-sub-tab";
import { FranchiseAuthorizationsSubTab } from "./franchise-authorizations-sub-tab";
import { FranchiseAgreementsSubTab } from "./franchise-agreements-sub-tab";

/**
 * 设置 → 加盟商管理 tab（M2.3 + M2.4）
 *
 * 三个 sub-tab：
 *  - 加盟商列表（M2.3a+b）— Organization CRUD
 *  - 用户授权（M2.3c）— UserOrganization CRUD
 *  - 加盟协议（M2.4）— FranchiseAgreement CRUD + 七牛 PDF 上传
 */
export function FranchiseTab() {
  const [tab, setTab] = useState("organizations");

  return (
    <Tabs value={tab} onValueChange={setTab} className="h-full flex flex-col gap-4">
      <TabsList className="shrink-0 self-start">
        <TabsTrigger value="organizations">加盟商列表</TabsTrigger>
        <TabsTrigger value="authorizations">用户授权</TabsTrigger>
        <TabsTrigger value="agreements">加盟协议</TabsTrigger>
      </TabsList>
      <TabsContent value="organizations" className="flex-1 min-h-0">
        <FranchiseOrganizationsSubTab />
      </TabsContent>
      <TabsContent value="authorizations" className="flex-1 min-h-0">
        <FranchiseAuthorizationsSubTab />
      </TabsContent>
      <TabsContent value="agreements" className="flex-1 min-h-0">
        <FranchiseAgreementsSubTab />
      </TabsContent>
    </Tabs>
  );
}
