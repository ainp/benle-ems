"use client";

import { useSession } from "next-auth/react";
import { hasPermission, isSuperAdmin, type RoleCode } from "@/lib/permissions";
import { getDataScope } from "@/lib/data-scope";

/** 前端权限 Hook，提供角色/校区/权限判断 */
export function useAuth() {
  const { data: session, status } = useSession();

  const userId = session?.user?.id ?? "";
  const roles = (session?.user?.roles ?? []) as RoleCode[];
  const campusIds = session?.user?.campusIds ?? [];
  const isSuper = isSuperAdmin(roles);
  const dataScope = getDataScope({ isSuperAdmin: isSuper, roles });

  return {
    session,
    status,
    userId,
    roles,
    campusIds,
    isSuperAdmin: isSuper,
    /** 数据可见范围：与后端 getDataScope(ctx) 共用同一函数 */
    dataScope,
    /** 检查是否有某个模块权限 */
    can: (permission: string) => hasPermission(roles, permission),
    /** 检查是否有某个校区的访问权限 */
    hasCampusAccess: (campusId: string) => isSuper || campusIds.includes(campusId),
  };
}
