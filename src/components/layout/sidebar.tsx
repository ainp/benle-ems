"use client";

import { usePathname, useRouter } from "next/navigation";
import {
  Users, GraduationCap, ShoppingCart, Calendar, Clock,
  Gift, BarChart3, Settings, Megaphone, CreditCard, Home,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { CampusSwitcher } from "./campus-switcher";
import { Separator } from "@/components/ui/separator";
import { useAuth } from "@/hooks/use-auth";
import { useTabStore, getTabTitle } from "@/hooks/use-tab-store";

interface NavItem {
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  permission?: string;
  hideForRoles?: string[];
}

const navItems: NavItem[] = [
  { title: "首页", href: "/", icon: Home },
  { title: "线索管理", href: "/marketing", icon: Megaphone, permission: "marketing:read" },
  { title: "学生管理", href: "/students", icon: Users, permission: "students:read" },
  { title: "订单管理", href: "/orders", icon: ShoppingCart, permission: "orders:read", hideForRoles: ["teacher"] },
  { title: "财务管理", href: "/finance", icon: CreditCard, permission: "finance:read" },
  { title: "班级排课", href: "/classes", icon: Calendar, permission: "classes:read" },
  { title: "课时管理", href: "/class-hours", icon: Clock, permission: "class-hours:read" },
  { title: "优惠管理", href: "/promotions", icon: Gift, permission: "promotions:read" },
  { title: "数据报表", href: "/reports", icon: BarChart3, permission: "reports:read" },
  { title: "系统设置", href: "/settings", icon: Settings },
];

export function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { session, can, roles } = useAuth();
  const { openTab, setActive } = useTabStore();

  const visibleItems = navItems.filter((item) => {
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

  return (
    <aside className="flex h-screen w-60 flex-col border-r bg-sidebar-background">
      <div className="flex h-14 items-center px-4">
        <GraduationCap className="mr-2 h-6 w-6" />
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
              ? pathname === "/"
              : pathname === item.href || pathname.startsWith(item.href + "/");
            return (
              <li key={item.href}>
                <a href={item.href}
                  onClick={(e) => handleNavClick(e, item.href)}
                  className={cn(
                    "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                    isActive
                      ? "bg-sidebar-accent text-sidebar-accent-foreground"
                      : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                  )}>
                  <item.icon className="h-4 w-4" />
                  {item.title}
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
