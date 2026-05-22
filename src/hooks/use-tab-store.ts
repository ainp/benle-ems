"use client";

import { create } from "zustand";
import { persist } from "zustand/middleware";
import { ALL_REPORT_SUB_NAV_TABS } from "@/lib/sub-nav-config";
import { HOME_ROLES } from "@/lib/home-role";

const HOME_ROLE_REGEX = new RegExp(`^/home/(${HOME_ROLES.join("|")})$`);

const MAX_TABS = 15;

export interface Tab {
  key: string;       // 路由路径
  title: string;     // 显示标题
  closable: boolean; // 首页不可关闭
}

interface TabStore {
  tabs: Tab[];
  activeKey: string;
  openTab: (key: string, title: string) => void;
  closeTab: (key: string) => void;
  closeOthers: (key: string) => void;
  closeRight: (key: string) => void;
  closeAll: () => void;
  setActive: (key: string) => void;
  clearAll: () => void;
}

const HOME_TAB: Tab = { key: "/", title: "首页", closable: false };

export const useTabStore = create<TabStore>()(
  persist(
    (set, get) => ({
      tabs: [HOME_TAB],
      activeKey: "/",

      openTab: (key, title) => {
        const { tabs } = get();
        const exists = tabs.find((t) => t.key === key);
        if (exists) {
          set({ activeKey: key });
          return;
        }
        const newTabs = [...tabs, { key, title, closable: true }];
        // 超过上限时关闭最左侧可关闭的 Tab
        while (newTabs.length > MAX_TABS) {
          const idx = newTabs.findIndex((t) => t.closable && t.key !== key);
          if (idx === -1) break;
          newTabs.splice(idx, 1);
        }
        set({ tabs: newTabs, activeKey: key });
      },

      closeTab: (key) => {
        const { tabs, activeKey } = get();
        const tab = tabs.find((t) => t.key === key);
        if (!tab || !tab.closable) return;
        const newTabs = tabs.filter((t) => t.key !== key);
        if (activeKey === key) {
          // 激活相邻 Tab：优先右边，其次左边
          const oldIdx = tabs.findIndex((t) => t.key === key);
          const nextActive = newTabs[Math.min(oldIdx, newTabs.length - 1)];
          set({ tabs: newTabs, activeKey: nextActive?.key || "/" });
        } else {
          set({ tabs: newTabs });
        }
      },

      closeOthers: (key) => {
        const { tabs } = get();
        const newTabs = tabs.filter((t) => !t.closable || t.key === key);
        set({ tabs: newTabs, activeKey: key });
      },

      closeRight: (key) => {
        const { tabs, activeKey } = get();
        const idx = tabs.findIndex((t) => t.key === key);
        const newTabs = tabs.filter((t, i) => i <= idx || !t.closable);
        const stillHasActive = newTabs.some((t) => t.key === activeKey);
        set({ tabs: newTabs, activeKey: stillHasActive ? activeKey : key });
      },

      closeAll: () => {
        set({ tabs: [HOME_TAB], activeKey: "/" });
      },

      setActive: (key) => {
        set({ activeKey: key });
      },

      clearAll: () => {
        set({ tabs: [HOME_TAB], activeKey: "/" });
      },
    }),
    {
      name: "ems-tabs",
      version: 3,
      // 版本升级时清空旧数据，确保首页 Tab 正确（v3：归一化 /home/{role} 到 /，清理双首页残留）
      migrate: () => ({ tabs: [HOME_TAB], activeKey: "/" }),
    }
  )
);

/** 是否属于首页路由族（/ 或 /home/{role}）
 *
 * 首页改造后 / 会客户端 redirect 到 /home/{role}，6 个角色首页共享同一个不可关闭 tab。
 */
export function isHomeRoute(pathname: string): boolean {
  return pathname === "/" || HOME_ROLE_REGEX.test(pathname);
}

/** 路由归一化：首页族统一归一化为 "/"，其余原样返回。
 *
 * 用于 tab key 与 keep-alive cache key，保证整组首页共用一个 tab 槽位。
 */
export function normalizeTabKey(pathname: string): string {
  return isHomeRoute(pathname) ? "/" : pathname;
}

/** 路由 → Tab 标题映射
 *
 * 一级路径手写；reports/* 子页 sub-nav 从 sub-nav-config 运行时合并，避免重复维护。
 * 注意：/home/{role} 6 个路径经 normalizeTabKey 归一化为 "/" 后才查表，不必单独登记。
 */
const ROUTE_TITLES: Record<string, string> = {
  "/": "首页",
  "/marketing": "线索管理",
  "/students": "学生管理",
  "/schoolin": "校英 SchoolIn",
  "/schoolin/audit": "校英审计日志",
  "/orders": "订单管理",
  "/finance": "财务管理",
  "/classes": "班级排课",
  "/remedials": "补课管理",
  "/class-hours": "课时管理",
  "/notifications": "站内消息",
  "/reports": "数据报表",
  "/reports/legacy": "报表归档",
  "/settings": "系统设置",
  "/admin/franchise/organizations": "加盟商管理",
  "/admin/franchise/settlements": "加盟分润",
  "/admin/jobs": "任务管理",
  ...Object.fromEntries(ALL_REPORT_SUB_NAV_TABS.map((t) => [t.path, t.label])),
};

/** 动态路由标题匹配规则 */
const DYNAMIC_TITLES: Array<{ pattern: RegExp; title: string }> = [
  { pattern: /^\/marketing\/[^/]+$/, title: "线索详情" },
  { pattern: /^\/students\/[^/]+$/, title: "学生详情" },
  { pattern: /^\/admin\/franchise\/organizations\/[^/]+$/, title: "加盟商详情" },
  { pattern: /^\/orders\/create$/, title: "新建订单" },
  { pattern: /^\/orders\/[^/]+$/, title: "订单详情" },
  { pattern: /^\/classes\/[^/]+$/, title: "班级详情" },
];

export function getTabTitle(pathname: string): string {
  const key = normalizeTabKey(pathname);
  if (ROUTE_TITLES[key]) return ROUTE_TITLES[key];
  for (const { pattern, title } of DYNAMIC_TITLES) {
    if (pattern.test(key)) return title;
  }
  return "页面";
}
