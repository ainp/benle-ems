"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const TABS = [
  { path: "/reports/teaching", label: "我的班级" },
  { path: "/reports/teaching/attendance", label: "出勤热力" },
  { path: "/reports/teaching/efficiency", label: "教师人效" },
];

export default function TeachingReportsLayout({ children }: { children: React.ReactNode }) {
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
