"use client";

import { GraduationCap } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useCampusStore } from "@/hooks/use-campus";
import { useRoleNamesStore } from "@/hooks/use-role-names";

export interface HomeHeaderProps {
  title?: string;
  subtitle?: string;
}

export function HomeHeader({ title, subtitle }: HomeHeaderProps) {
  const { session, roles } = useAuth();
  const campusName = useCampusStore((s) => s.campusName);
  const roleNameMap = useRoleNamesStore((s) => s.map);
  const userName = session?.user?.name || "用户";
  const displayRoles = roles.map((r) => roleNameMap[r] || r).join("、");

  return (
    <div className="flex items-center gap-4">
      <GraduationCap className="h-10 w-10 text-muted-foreground/40" />
      <div>
        <h1 className="text-2xl font-semibold leading-tight">{title ?? `你好，${userName}！`}</h1>
        <p className="text-sm text-muted-foreground">
          {subtitle ?? (
            <>
              {campusName && <span>当前校区：{campusName}</span>}
              {displayRoles && <span className="ml-3">角色：{displayRoles}</span>}
            </>
          )}
        </p>
      </div>
    </div>
  );
}
