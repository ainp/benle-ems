/**
 * 侧栏导航配置（单一来源）— Option B 静态编辑式分组
 *
 * 设计依据见 tasks/plan_ui_ux_upgrade.md §导航 IA 实施规划：
 *  - 14 项纯平铺 → 5 簇编辑式分组（段标 + 留白，全程可见、无折叠交互）。
 *  - 仅 super_admin/campus_admin 等重角色受益；稀疏角色须自动退化。
 *
 * 本文件刻意保持「纯」：只 import lucide-react（普通 npm 包），不引任何 `@/` 别名，
 * 这样既被 sidebar.tsx 渲染消费，也能被 `npx tsx scripts/verify-nav-ia-dev.mjs`
 * 直接 import 做确定性退化单测（零额外凭证、无需起浏览器）。
 */
import type { ComponentType } from "react";
import {
  Users, ShoppingCart, Calendar, Clock,
  BarChart3, Settings, Megaphone, CreditCard, Home, CalendarClock, Network, ListChecks, Wallet, Building2,
} from "lucide-react";

export interface NavItem {
  title: string;
  href: string;
  icon: ComponentType<{ className?: string }>;
  permission?: string;
  hideForRoles?: string[];
  superAdminOnly?: boolean;
  /** M3-A：HQ（orgScopeAll）或 franchisee_owner/admin 可见 */
  franchiseAccess?: boolean;
}

export interface NavGroup {
  /** 段标；省略 = 该簇不渲染段标（如「首页」置顶簇）。 */
  label?: string;
  items: NavItem[];
}

/**
 * 5 簇分组（顺序即渲染顺序）。簇内项的权限/角色门控字段与旧平铺版逐字一致，
 * 仅重新归簇，不改任何 href/permission/可见性语义。
 */
export const NAV_GROUPS: NavGroup[] = [
  {
    // 置顶簇：无段标
    items: [
      { title: "首页", href: "/", icon: Home },
    ],
  },
  {
    label: "招生获客",
    items: [
      { title: "线索管理", href: "/marketing", icon: Megaphone, permission: "marketing:read" },
      { title: "学生管理", href: "/students", icon: Users, permission: "students:read" },
      { title: "校英 SchoolIn", href: "/schoolin", icon: Network, permission: "schoolin:read" },
    ],
  },
  {
    label: "交易财务",
    items: [
      { title: "订单管理", href: "/orders", icon: ShoppingCart, permission: "orders:read", hideForRoles: ["teacher"] },
      { title: "财务管理", href: "/finance", icon: CreditCard, permission: "finance:read" },
    ],
  },
  {
    label: "教务",
    items: [
      { title: "班级排课", href: "/classes", icon: Calendar, permission: "classes:read" },
      { title: "补课管理", href: "/remedials", icon: CalendarClock, permission: "classes:read" },
      { title: "课时管理", href: "/class-hours", icon: Clock, permission: "class-hours:read" },
    ],
  },
  {
    label: "系统",
    items: [
      { title: "数据报表", href: "/reports", icon: BarChart3, permission: "reports:read" },
      { title: "系统设置", href: "/settings", icon: Settings },
      { title: "加盟商管理", href: "/admin/franchise/organizations", icon: Building2, superAdminOnly: true },
      { title: "加盟分润", href: "/admin/franchise/settlements", icon: Wallet, franchiseAccess: true },
      { title: "任务管理", href: "/admin/jobs", icon: ListChecks, superAdminOnly: true },
    ],
  },
];

/** 当前用户的可见性上下文（与 useAuth 暴露的字段对应）。 */
export interface NavVisibilityCtx {
  can: (permission: string) => boolean;
  roles: readonly string[];
  isSuperAdmin: boolean;
  hasFranchiseScope: boolean;
}

/** 渲染就绪的簇：label 经退化规则解析后可能被抹掉。 */
export interface ResolvedNavGroup {
  label?: string;
  items: NavItem[];
}

/** 单项可见性判定 —— 与旧 sidebar.tsx visibleItems 过滤逐条等价。 */
function isItemVisible(item: NavItem, ctx: NavVisibilityCtx): boolean {
  if (item.superAdminOnly && !ctx.isSuperAdmin) return false;
  if (item.franchiseAccess && !ctx.hasFranchiseScope) return false;
  if (item.permission && !ctx.can(item.permission)) return false;
  if (item.hideForRoles?.some((r) => ctx.roles.includes(r))) return false;
  return true;
}

/**
 * 按当前用户解析可见簇 + 段标退化规则：
 *  ① 簇内可见项 0 → 整簇（含段标）不渲染
 *  ② 簇内可见项 1 → 渲染该项但抹掉段标（避免「1 项顶标题」噪音）
 *  ③ 簇内可见项 ≥2 → 保留段标
 * 纯函数，无副作用，便于直接单测。
 */
export function selectVisibleNavGroups(
  groups: NavGroup[],
  ctx: NavVisibilityCtx,
): ResolvedNavGroup[] {
  const out: ResolvedNavGroup[] = [];
  for (const group of groups) {
    const items = group.items.filter((it) => isItemVisible(it, ctx));
    if (items.length === 0) continue;
    out.push({ label: items.length >= 2 ? group.label : undefined, items });
  }
  return out;
}
