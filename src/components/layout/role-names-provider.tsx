"use client";

import { useEffect } from "react";
import { useRoleNamesStore } from "@/hooks/use-role-names";

/** 应用启动时拉一次角色名称缓存（仅当登录后） */
export function RoleNamesProvider({ children }: { children: React.ReactNode }) {
  const refresh = useRoleNamesStore((s) => s.refresh);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return <>{children}</>;
}
