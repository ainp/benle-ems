"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  Users, GraduationCap, ShoppingCart, Calendar, Clock,
  BarChart3, Settings, Megaphone, CreditCard, Home, CalendarClock, Network, ListChecks, Wallet, Building2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { CampusSwitcher } from "./campus-switcher";
import { Separator } from "@/components/ui/separator";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/hooks/use-auth";
import { useTabStore, getTabTitle } from "@/hooks/use-tab-store";
import { useCampusStore } from "@/hooks/use-campus";
import { PENDING_REMEDIAL_DEFAULT_RECENT_DAYS } from "@/schemas/class";

interface NavItem {
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  permission?: string;
  hideForRoles?: string[];
  superAdminOnly?: boolean;
  /** M3-A：HQ（orgScopeAll）或 franchisee_owner/admin 可见 */
  franchiseAccess?: boolean;
}

const navItems: NavItem[] = [
  { title: "首页", href: "/", icon: Home },
  { title: "线索管理", href: "/marketing", icon: Megaphone, permission: "marketing:read" },
  { title: "学生管理", href: "/students", icon: Users, permission: "students:read" },
  { title: "校英 SchoolIn", href: "/schoolin", icon: Network, permission: "schoolin:read" },
  { title: "订单管理", href: "/orders", icon: ShoppingCart, permission: "orders:read", hideForRoles: ["teacher"] },
  { title: "财务管理", href: "/finance", icon: CreditCard, permission: "finance:read" },
  { title: "班级排课", href: "/classes", icon: Calendar, permission: "classes:read" },
  { title: "补课管理", href: "/remedials", icon: CalendarClock, permission: "classes:read" },
  { title: "课时管理", href: "/class-hours", icon: Clock, permission: "class-hours:read" },
  { title: "数据报表", href: "/reports", icon: BarChart3, permission: "reports:read" },
  { title: "系统设置", href: "/settings", icon: Settings },
  { title: "加盟商管理", href: "/admin/franchise/organizations", icon: Building2, superAdminOnly: true },
  { title: "加盟分润", href: "/admin/franchise/settlements", icon: Wallet, franchiseAccess: true },
  { title: "任务管理", href: "/admin/jobs", icon: ListChecks, superAdminOnly: true },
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

  return (
    <aside className="flex h-screen w-60 flex-col border-r bg-sidebar-background">
      <div className="flex h-14 items-center px-4">
        <GraduationCap className="mr-2 h-6 w-6 text-primary" />
        <span className="text-lg font-semibold">EMS 教务系统</span>
      </div>

      <Separator />

      <div className="px-3 py-3">
        <CampusSwitcher />
      </div>

      <Separator />

      <nav className="flex-1 overflow-y-auto px-3 py-2">
        <ul className="space-y-1">
          {visibleItems.map((item) => {
            const isActive = item.href === "/"
              ? pathname === "/" || pathname.startsWith("/home/")
              : pathname === item.href || pathname.startsWith(item.href + "/");
            return (
              <li key={item.href}>
                <a href={item.href}
                  onClick={(e) => handleNavClick(e, item.href)}
                  onMouseEnter={() => handleHover(item.href)}
                  className={cn(
                    "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                    isActive
                      ? "bg-sidebar-primary text-sidebar-primary-foreground"
                      : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                  )}>
                  <item.icon className="h-4 w-4" />
                  <span className="flex-1">{item.title}</span>
                  {item.href === "/remedials" && pendingRemedialCount > 0 && (
                    <Badge variant="destructive" className="h-4 min-w-4 px-1 text-[10px]">
                      {pendingRemedialCount > 99 ? "99+" : pendingRemedialCount}
                    </Badge>
                  )}
                </a>
              </li>
            );
          })}
        </ul>
      </nav>

      <Separator />
      <div className="p-3">
        <div className="flex items-center gap-2 rounded-md px-3 py-2 text-sm text-muted-foreground">
          <div className="h-7 w-7 rounded-full bg-muted flex items-center justify-center text-xs font-medium">
            {firstChar}
          </div>
          <span className="truncate">{userName}</span>
        </div>
      </div>
    </aside>
  );
}
