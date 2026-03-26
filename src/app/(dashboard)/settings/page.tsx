"use client";

import { useState } from "react";
import {
  Tabs, TabsContent, TabsList, TabsTrigger,
} from "@/components/ui/tabs";
import { useAuth } from "@/hooks/use-auth";
import { CampusesTab } from "./campuses-tab";
import { CoursesTab } from "./courses-tab";
import { GoodsTab } from "./goods-tab";
import { SchoolsTab } from "./schools-tab";
import { UsersTab } from "./users-tab";
import { RolesTab } from "./roles-tab";
import { DictsTab } from "./dicts-tab";
import { DiscountPoliciesTab } from "./discount-policies-tab";

export default function SettingsPage() {
  const { isSuperAdmin, roles, can } = useAuth();
  const isAdmin = isSuperAdmin || roles.includes("campus_admin");
  const hasSettingsRead = can("settings:read");
  const defaultTab = isSuperAdmin ? "campuses" : isAdmin ? "users" : hasSettingsRead ? "roles" : "schools";
  const [tab, setTab] = useState(defaultTab);

  return (
    <div className="h-full flex flex-col gap-4">
      <div className="shrink-0">
        <h1 className="text-2xl font-semibold">系统设置</h1>
        <p className="mt-1 text-sm text-muted-foreground">校区、课程、商品、优惠政策、学校、用户、角色和字典管理</p>
      </div>

      <Tabs value={tab} onValueChange={setTab} className="flex-1 min-h-0 flex flex-col">
        <TabsList className="shrink-0">
          {isSuperAdmin && <TabsTrigger value="campuses">校区管理</TabsTrigger>}
          {isSuperAdmin && <TabsTrigger value="courses">课程管理</TabsTrigger>}
          {isSuperAdmin && <TabsTrigger value="goods">商品管理</TabsTrigger>}
          {isSuperAdmin && <TabsTrigger value="discount-policies">优惠政策</TabsTrigger>}
          <TabsTrigger value="schools">学校管理</TabsTrigger>
          {isAdmin && <TabsTrigger value="users">用户管理</TabsTrigger>}
          {hasSettingsRead && <TabsTrigger value="roles">角色管理</TabsTrigger>}
          {hasSettingsRead && <TabsTrigger value="dicts">字典管理</TabsTrigger>}
        </TabsList>

        {isSuperAdmin && <TabsContent value="campuses" className="flex-1 min-h-0"><CampusesTab /></TabsContent>}
        {isSuperAdmin && <TabsContent value="courses" className="flex-1 min-h-0"><CoursesTab /></TabsContent>}
        {isSuperAdmin && <TabsContent value="goods" className="flex-1 min-h-0"><GoodsTab /></TabsContent>}
        {isSuperAdmin && <TabsContent value="discount-policies" className="flex-1 min-h-0"><DiscountPoliciesTab /></TabsContent>}
        <TabsContent value="schools" className="flex-1 min-h-0"><SchoolsTab /></TabsContent>
        {isAdmin && <TabsContent value="users" className="flex-1 min-h-0"><UsersTab /></TabsContent>}
        {hasSettingsRead && <TabsContent value="roles" className="flex-1 min-h-0"><RolesTab /></TabsContent>}
        {hasSettingsRead && <TabsContent value="dicts" className="flex-1 min-h-0"><DictsTab /></TabsContent>}
      </Tabs>
    </div>
  );
}
