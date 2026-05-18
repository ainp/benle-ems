"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  { path: "/reports/sales", label: "我的工作台" },
  { path: "/reports/sales/funnel", label: "线索漏斗" },
  { path: "/reports/sales/leaderboard", label: "业绩榜" },
  { path: "/reports/sales/renew", label: "续费率" },
  { path: "/reports/sales/visit-conversion", label: "到访转化" },
];

export default function SalesReportsLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  return (
    <div className="space-y-4">
      <nav className="flex gap-1 border-b">
        {TABS.map((t) => {
          const active = pathname === t.path;
          return (
            <Link
              key={t.path}
              href={t.path}
              className={cn(
                "px-4 py-2 -mb-px border-b-2 text-sm font-medium transition-colors",
                active ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {t.label}
            </Link>
          );
        })}
      </nav>
      {children}
    </div>
  );
}
