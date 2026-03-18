"use client";

import { GraduationCap } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useCampusStore } from "@/hooks/use-campus";

/** 首页：欢迎词 + 校区/角色信息（后续根据角色定制看板内容） */
export default function HomePage() {
  const { session, roles } = useAuth();
  const campusName = useCampusStore((s) => s.campusName);
  const userName = session?.user?.name || "用户";

  // 角色中文映射
  const roleNames: Record<string, string> = {
    super_admin: "超级管理员",
    campus_admin: "校区管理员",
    finance: "财务",
    sales: "销售",
    teacher: "教师",
    receptionist: "前台",
  };
  const displayRoles = roles.map((r) => roleNames[r] || r).join("、");

  return (
    <div className="flex flex-col items-center justify-center h-full gap-6">
      <GraduationCap className="h-16 w-16 text-muted-foreground/40" />
      <div className="text-center space-y-2">
        <h1 className="text-2xl font-semibold">你好，{userName}！</h1>
        <p className="text-muted-foreground">
          {campusName && <span>当前校区：{campusName}</span>}
          {displayRoles && <span className="ml-3">角色：{displayRoles}</span>}
        </p>
      </div>
      <p className="text-sm text-muted-foreground/60">欢迎使用 EMS 教务管理系统</p>
    </div>
  );
}
