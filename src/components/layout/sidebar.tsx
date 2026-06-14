"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { GraduationCap } from "lucide-react";
import { cn } from "@/lib/utils";
import { CampusSwitcher } from "./campus-switcher";
import { Separator } from "@/components/ui/separator";
import { Badge } from "@/components/ui/badge";
import { useAuth } from "@/hooks/use-auth";
import { useTabStore, getTabTitle } from "@/hooks/use-tab-store";
import { useCampusStore } from "@/hooks/use-campus";
import { PENDING_REMEDIAL_DEFAULT_RECENT_DAYS } from "@/schemas/class";
import { NAV_GROUPS, selectVisibleNavGroups } from "@/lib/nav-config";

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

  // 分组 + 段标退化规则（0 隐组 / 1 隐标 / ≥2 显标）集中在 nav-config 纯函数，便于单测
  const visibleGroups = selectVisibleNavGroups(NAV_GROUPS, {
    can,
    roles,
    isSuperAdmin,
    hasFranchiseScope,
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
        {visibleGroups.map((group, gi) => (
          <div key={group.label ?? `g-${gi}`} className={cn(gi > 0 && "mt-4")}>
            {group.label && (
              // 编辑式段标：小字号 + 字间距 + muted 灰 + 非交互、纯留白无盒子（minimalist-ui）
              <p className="select-none px-3 pb-1 text-[11px] font-medium tracking-wider text-muted-foreground">
                {group.label}
              </p>
            )}
            <ul className="space-y-1">
              {group.items.map((item) => {
                const isActive = item.href === "/"
                  ? pathname === "/" || pathname.startsWith("/home/")
                  : pathname === item.href || pathname.startsWith(item.href + "/");
                return (
                  <li key={item.href}>
                    <a href={item.href}
                      onClick={(e) => handleNavClick(e, item.href)}
                      onMouseEnter={() => handleHover(item.href)}
                      className={cn(
                        "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors duration-200",
                        "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring",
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
          </div>
        ))}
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
