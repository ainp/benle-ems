"use client";

import { useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { GraduationCap } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { inferHomeRole, isHomeRole } from "@/lib/home-role";

/**
 * 首页 redirect 分流器。
 *
 * 按 roles[0] / URL ?role= 跳转到 /home/{admin|campus|finance|sales|teacher|reception}。
 * 保留 / 作为入口（侧边栏「首页」链接固定指向 /，避免角色切换时 URL 失效）。
 */
export default function HomePage() {
  const router = useRouter();
  const search = useSearchParams();
  const { status, roles, isSuperAdmin } = useAuth();

  useEffect(() => {
    if (status !== "authenticated") return;

    const requestedRole = search.get("role");
    const target =
      isHomeRole(requestedRole) && (requestedRole !== "admin" || isSuperAdmin)
        ? requestedRole
        : inferHomeRole({ isSuperAdmin, roles });

    router.replace(`/home/${target}`);
  }, [status, roles, isSuperAdmin, search, router]);

  return (
    <div className="flex h-full items-center justify-center">
      <div className="flex flex-col items-center gap-3 text-muted-foreground">
        <GraduationCap className="size-10 animate-pulse" />
        <p className="text-sm">正在加载首页...</p>
      </div>
    </div>
  );
}
