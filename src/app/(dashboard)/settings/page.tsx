"use client";

import { useState, useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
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
import { QrCodesTab } from "./qr-codes-tab";
import { MerchantAccountsTab } from "./merchant-accounts-tab";
import { HolidaysTab } from "./holidays-tab";
import { TransfersTab } from "./transfers-tab";
import { ProxySettingsTab } from "./proxy-settings-tab";
import { usePageStateStore, getPageState } from "@/hooks/use-page-state";

const PAGE_KEY = "/settings";

export default function SettingsPage() {
  const { isSuperAdmin, roles, can } = useAuth();
  const isAdmin = isSuperAdmin || roles.includes("campus_admin");
  const hasSettingsRead = can("settings:read");
  const defaultTab = isSuperAdmin ? "campuses" : isAdmin ? "users" : hasSettingsRead ? "roles" : "schools";
  // 优先级：URL ?tab= > 持久化状态 > 默认（让 ⌘K 深链 /settings?tab=users&highlight=&q= 能直接定位）
  const searchParams = useSearchParams();
  // 收款账户 Tab 仅 campus_admin 可见：超管入口已收编到「校区管理」行内弹窗，
  // 但「校区管理」Tab 超管专属，campus_admin 必须保留此 Tab 作为唯一管理入口（行级过滤只看本 org）
  const showMerchantTab = isAdmin && !isSuperAdmin;
  const [tab, setTab] = useState(() => {
    const initial = searchParams.get("tab") || getPageState(PAGE_KEY, "tab", defaultTab);
    // 超管的旧深链/持久化状态兜底回默认（Tab 对其已下线，防空白内容区）
    return initial === "merchant-accounts" && !showMerchantTab ? defaultTab : initial;
  });
  const [highlightUserId, setHighlightUserId] = useState<string | null>(() => searchParams.get("highlight"));
  const [usersKeyword, setUsersKeyword] = useState<string | null>(() => searchParams.get("q"));

  // 响应后续深链（已停留在 /settings 时，⌘K 再次跳转需更新定位目标）
  useEffect(() => {
    const urlTab = searchParams.get("tab");
    const hl = searchParams.get("highlight");
    const q = searchParams.get("q");
    if (urlTab && (urlTab !== "merchant-accounts" || showMerchantTab)) setTab(urlTab);
    if (hl) setHighlightUserId(hl);
    if (q !== null) setUsersKeyword(q);
  }, [searchParams, showMerchantTab]);

  const settingsStateRef = useRef({ tab });
  settingsStateRef.current = { tab };
  useEffect(() => {
    return () => { usePageStateStore.getState().save(PAGE_KEY, settingsStateRef.current); };
  }, []);

  return (
    <div className="h-full flex flex-col gap-4">
      <div className="shrink-0">
        <h1 className="text-2xl font-semibold">系统设置</h1>
        <p className="mt-1 text-sm text-muted-foreground">校区、课程、商品、优惠政策、学校、用户、角色、字典和应急码管理</p>
      </div>

      <Tabs value={tab} onValueChange={setTab} className="flex-1 min-h-0 flex flex-col">
        <TabsList className="shrink-0">
          {isSuperAdmin && <TabsTrigger value="campuses">校区管理</TabsTrigger>}
          {isSuperAdmin && <TabsTrigger value="courses">课程管理</TabsTrigger>}
          {isSuperAdmin && <TabsTrigger value="goods">商品管理</TabsTrigger>}
          {isSuperAdmin && <TabsTrigger value="discount-policies">优惠政策</TabsTrigger>}
          {isSuperAdmin && <TabsTrigger value="holidays">假期管理</TabsTrigger>}
          <TabsTrigger value="schools">学校管理</TabsTrigger>
          {isAdmin && <TabsTrigger value="users">用户管理</TabsTrigger>}
          {hasSettingsRead && <TabsTrigger value="roles">角色管理</TabsTrigger>}
          {hasSettingsRead && <TabsTrigger value="dicts">字典管理</TabsTrigger>}
          {isAdmin && <TabsTrigger value="qr-codes">应急码管理</TabsTrigger>}
          {showMerchantTab && <TabsTrigger value="merchant-accounts">收款账户</TabsTrigger>}
          {isAdmin && <TabsTrigger value="transfers">转岗记录</TabsTrigger>}
          {isSuperAdmin && <TabsTrigger value="proxy">代理设置</TabsTrigger>}
        </TabsList>

        {isSuperAdmin && <TabsContent value="campuses" className="flex-1 min-h-0"><CampusesTab /></TabsContent>}
        {isSuperAdmin && <TabsContent value="courses" className="flex-1 min-h-0"><CoursesTab /></TabsContent>}
        {isSuperAdmin && <TabsContent value="goods" className="flex-1 min-h-0"><GoodsTab /></TabsContent>}
        {isSuperAdmin && <TabsContent value="discount-policies" className="flex-1 min-h-0"><DiscountPoliciesTab /></TabsContent>}
        {isSuperAdmin && <TabsContent value="holidays" className="flex-1 min-h-0"><HolidaysTab /></TabsContent>}
        <TabsContent value="schools" className="flex-1 min-h-0"><SchoolsTab /></TabsContent>
        {isAdmin && <TabsContent value="users" className="flex-1 min-h-0"><UsersTab highlightUserId={highlightUserId} initialKeyword={usersKeyword} /></TabsContent>}
        {hasSettingsRead && <TabsContent value="roles" className="flex-1 min-h-0"><RolesTab /></TabsContent>}
        {hasSettingsRead && <TabsContent value="dicts" className="flex-1 min-h-0"><DictsTab /></TabsContent>}
        {isAdmin && <TabsContent value="qr-codes" className="flex-1 min-h-0"><QrCodesTab /></TabsContent>}
        {showMerchantTab && <TabsContent value="merchant-accounts" className="flex-1 min-h-0"><MerchantAccountsTab /></TabsContent>}
        {isAdmin && <TabsContent value="transfers" className="flex-1 min-h-0"><TransfersTab /></TabsContent>}
        {isSuperAdmin && <TabsContent value="proxy" className="flex-1 min-h-0"><ProxySettingsTab /></TabsContent>}
      </Tabs>
    </div>
  );
}
