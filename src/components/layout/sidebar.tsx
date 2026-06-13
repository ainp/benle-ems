"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  Users, GraduationCap, ShoppingCart, Calendar, Clock,
  BarChart3, Settings, Megaphone, CreditCard, Home, CalendarClock, Network, ListChecks, Wallet, Building2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { CampusSwitcher } from "./campus-switcher";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/hooks/use-auth";
import { useTabStore, getTabTitle } from "@/hooks/use-tab-store";
import { useCampusStore } from "@/hooks/use-campus";
import { PENDING_REMEDIAL_DEFAULT_RECENT_DAYS } from "@/schemas/class";

type NavGroup = "overview" | "acquisition" | "teaching" | "finance" | "analytics" | "franchise" | "system";

interface NavItem {
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  group: NavGroup;
  permission?: string;
  hideForRoles?: string[];
  superAdminOnly?: boolean;
  /** M3-A：HQ（orgScopeAll）或 franchisee_owner/admin 可见 */
  franchiseAccess?: boolean;
}

const navItems: NavItem[] = [
  { title: "首页", href: "/", icon: Home, group: "overview" },
  { title: "线索管理", href: "/marketing", icon: Megaphone, permission: "marketing:read", group: "acquisition" },
  { title: "学生管理", href: "/students", icon: Users, permission: "students:read", group: "acquisition" },
  { title: "校英 SchoolIn", href: "/schoolin", icon: Network, permission: "schoolin:read", group: "acquisition" },
  { title: "班级排课", href: "/classes", icon: Calendar, permission: "classes:read", group: "teaching" },
  { title: "补课管理", href: "/remedials", icon: CalendarClock, permission: "classes:read", group: "teaching" },
  { title: "课时管理", href: "/class-hours", icon: Clock, permission: "class-hours:read", group: "teaching" },
  { title: "订单管理", href: "/orders", icon: ShoppingCart, permission: "orders:read", hideForRoles: ["teacher"], group: "finance" },
  { title: "财务管理", href: "/finance", icon: CreditCard, permission: "finance:read", group: "finance" },
  { title: "数据报表", href: "/reports", icon: BarChart3, permission: "reports:read", group: "analytics" },
  { title: "加盟商管理", href: "/admin/franchise/organizations", icon: Building2, superAdminOnly: true, group: "franchise" },
  { title: "加盟分润", href: "/admin/franchise/settlements", icon: Wallet, franchiseAccess: true, group: "franchise" },
  { title: "系统设置", href: "/settings", icon: Settings, group: "system" },
  { title: "任务管理", href: "/admin/jobs", icon: ListChecks, superAdminOnly: true, group: "system" },
];

const GROUPS: { key: NavGroup; label: string }[] = [
  { key: "overview", label: "" },
  { key: "acquisition", label: "招生获客" },
  { key: "teaching", label: "教学教务" },
  { key: "finance", label: "财务交易" },
  { key: "analytics", label: "数据分析" },
  { key: "franchise", label: "加盟运营" },
  { key: "system", label: "系统" },
];

export function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { session, can, roles, isSuperAdmin } = useAuth();
  const { openTab, setActive } = useTabStore();
  const { campusId } = useCampusStore();
  const [pendingRemedialCount, setPendingRemedialCount] = useState(0);

  // 侧边栏徽标：60s 轮询待安排补课数量
  useEffect(() => {
    if (!can("classes:read")) return;
    let cancelled = false;
    const load = async () => {
      try {
        // 默认口径 = 最近 30 天（与补课管理列表默认筛选一致，全量计数永远 99+ 无意义）
        const params = new URLSearchParams({
          countOnly: "1",
          recentDays: String(PENDING_REMEDIAL_DEFAULT_RECENT_DAYS),
        });
        if (campusId) params.set("campusId", campusId);
        const res = await fetch(`/api/remedials/pending?${params}`);
        const j = await res.json();
        if (!cancelled && j.success) setPendingRemedialCount(j.data.count || 0);
      } catch { /* ignore */ }
    };
    load();
    const timer = setInterval(load, 60_000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [campusId, can]);

  const orgScopeAll = session?.user?.orgScopeAll ?? false;
  const scopeRoles = session?.user?.scopeRoles ?? [];
  const hasFranchiseScope =
    orgScopeAll || scopeRoles.some((r) => r === "franchisee_owner" || r === "franchisee_admin");

  const visibleItems = navItems.filter((item) => {
    if (item.superAdminOnly && !isSuperAdmin) return false;
    if (item.franchiseAccess && !hasFranchiseScope) return false;
    if (item.permission && !can(item.permission)) return false;
    if (item.hideForRoles?.some((r) => roles.includes(r as never))) return false;
    return true;
  });

  const userName = session?.user?.name || "用户";
  const firstChar = userName.charAt(0);

  function handleNavClick(e: React.MouseEvent, href: string) {
    e.preventDefault();
    openTab(href, getTabTitle(href));
    setActive(href);
    router.push(href);
  }

  // 鼠标悬停时预取目标路由的 JS chunk 与 RSC 数据，点击时几乎瞬间切换
  function handleHover(href: string) {
    router.prefetch(href);
  }

  function renderItem(item: NavItem) {
    const isActive = item.href === "/"
      ? pathname === "/" || pathname.startsWith("/home/")
      : pathname === item.href || pathname.startsWith(item.href + "/");
    return (
      <li key={item.href}>
        <a
          href={item.href}
          onClick={(e) => handleNavClick(e, item.href)}
          onMouseEnter={() => handleHover(item.href)}
          className={cn(
            "relative flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
            isActive
              ? "bg-sidebar-accent text-sidebar-accent-foreground"
              : "text-sidebar-foreground hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground"
          )}
        >
          {isActive && (
            <span className="absolute left-0 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full bg-sidebar-primary" />
          )}
          <item.icon className="h-4 w-4 shrink-0" />
          <span className="flex-1 truncate">{item.title}</span>
          {item.href === "/remedials" && pendingRemedialCount > 0 && (
            <Badge variant="destructive" className="h-4 min-w-4 px-1 text-[10px]">
              {pendingRemedialCount > 99 ? "99+" : pendingRemedialCount}
            </Badge>
          )}
        </a>
      </li>
    );
  }

  return (
    <aside className="flex h-screen w-60 flex-col bg-sidebar text-sidebar-foreground">
      {/* 品牌区：黄色图标点缀呼应 logo 双圆点 */}
      <div className="flex h-14 items-center gap-2 px-4 text-sidebar-accent-foreground">
        <GraduationCap className="h-6 w-6 text-sidebar-primary" />
        <span className="text-base font-bold tracking-tight">EMS 教务系统</span>
      </div>

      <div className="border-t border-sidebar-border/60 px-3 py-3">
        <CampusSwitcher />
      </div>

      <nav className="flex-1 overflow-y-auto border-t border-sidebar-border/60 px-3 py-2">
        {GROUPS.map((g) => {
          const items = visibleItems.filter((it) => it.group === g.key);
          if (items.length === 0) return null;
          return (
            <div key={g.key} className="mb-1">
              {g.label && (
                <div className="px-3 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-wider text-sidebar-foreground/45">
                  {g.label}
                </div>
              )}
              <ul className="space-y-0.5">{items.map(renderItem)}</ul>
            </div>
          );
        })}
      </nav>

      <div className="border-t border-sidebar-border/60 p-3">
        <div className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-sidebar-primary text-sm font-semibold text-sidebar-primary-foreground">
            {firstChar}
          </div>
          <span className="truncate text-sidebar-foreground">{userName}</span>
        </div>
      </div>
    </aside>
  );
}
