"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  { path: "/reports/exec", label: "公司大盘" },
  { path: "/reports/exec/campus-matrix", label: "校区对比" },
  { path: "/reports/exec/revenue-timeline", label: "收入时间线" },
  { path: "/reports/exec/anomalies", label: "对账异常" },
  { path: "/reports/exec/balance-sheet", label: "资产负债" },
];

export default function ExecReportsLayout({ children }: { children: React.ReactNode }) {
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
