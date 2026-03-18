"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Users,
  GraduationCap,
  ShoppingCart,
  Calendar,
  Clock,
  Gift,
  BarChart3,
  Settings,
  Megaphone,
  CreditCard,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { CampusSwitcher } from "./campus-switcher";
import { Separator } from "@/components/ui/separator";
import { useAuth } from "@/hooks/use-auth";

interface NavItem {
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  /** 需要的权限（不设置则所有登录用户可见） */
  permission?: string;
  /** 指定角色不可见 */
  hideForRoles?: string[];
}

const navItems: NavItem[] = [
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
  const { session, can, roles } = useAuth();

  // 按权限过滤菜单项 + 角色隐藏
  const visibleItems = navItems.filter((item) => {
    if (item.permission && !can(item.permission)) return false;
    if (item.hideForRoles?.some((r) => roles.includes(r as never))) return false;
    return true;
  });

  // 用户显示信息
  const userName = session?.user?.name || "用户";
  const firstChar = userName.charAt(0);

  return (
    <aside className="flex h-screen w-60 flex-col border-r bg-sidebar-background">
      {/* 顶部 Logo */}
      <div className="flex h-14 items-center px-4">
        <GraduationCap className="mr-2 h-6 w-6" />
        <span className="text-lg font-semibold">EMS 教务系统</span>
      </div>

      <Separator />

      {/* 校区切换器 */}
      <div className="px-3 py-3">
        <CampusSwitcher />
      </div>

      <Separator />

      {/* 导航菜单 */}
      <nav className="flex-1 overflow-y-auto px-3 py-2">
        <ul className="space-y-1">
          {visibleItems.map((item) => {
            const isActive =
              pathname === item.href ||
              pathname.startsWith(item.href + "/");
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className={cn(
                    "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                    isActive
                      ? "bg-sidebar-accent text-sidebar-accent-foreground"
                      : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                  )}
                >
                  <item.icon className="h-4 w-4" />
                  {item.title}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {/* 底部用户信息 */}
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
