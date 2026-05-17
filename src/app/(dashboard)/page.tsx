"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell, CalendarClock, GraduationCap } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { useCampusStore } from "@/hooks/use-campus";
import { useTabStore, getTabTitle } from "@/hooks/use-tab-store";
import { useRoleNamesStore } from "@/hooks/use-role-names";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

/** 首页：欢迎词 + 校区/角色信息 + 待办卡片 */
export default function HomePage() {
  const { session, roles, can } = useAuth();
  const router = useRouter();
  const { openTab, setActive } = useTabStore();
  const campusId = useCampusStore((s) => s.campusId);
  const campusName = useCampusStore((s) => s.campusName);
  const userName = session?.user?.name || "用户";

  const [pendingRemedial, setPendingRemedial] = useState<number>(0);
  const [unreadCount, setUnreadCount] = useState<number>(0);

  useEffect(() => {
    if (!can("classes:read")) return;
    const params = new URLSearchParams({ countOnly: "1" });
    if (campusId) params.set("campusId", campusId);
    fetch(`/api/remedials/pending?${params}`)
      .then((r) => r.json())
      .then((j) => { if (j.success) setPendingRemedial(j.data.count || 0); })
      .catch(() => { /* ignore */ });
  }, [campusId, can]);

  useEffect(() => {
    fetch(`/api/notifications/unread-count`)
      .then((r) => r.json())
      .then((j) => { if (j.success) setUnreadCount(j.data?.unreadCount ?? 0); })
      .catch(() => { /* ignore */ });
  }, []);

  const roleNameMap = useRoleNamesStore((s) => s.map);
  const displayRoles = roles.map((r) => roleNameMap[r] || r).join("、");

  function goRemedials() {
    openTab("/remedials", getTabTitle("/remedials"));
    setActive("/remedials");
    router.push("/remedials");
  }

  function goNotifications() {
    openTab("/notifications", getTabTitle("/notifications") || "站内消息");
    setActive("/notifications");
    router.push("/notifications");
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <GraduationCap className="h-10 w-10 text-muted-foreground/40" />
        <div>
          <h1 className="text-2xl font-semibold">你好，{userName}！</h1>
          <p className="text-sm text-muted-foreground">
            {campusName && <span>当前校区：{campusName}</span>}
            {displayRoles && <span className="ml-3">角色：{displayRoles}</span>}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {can("classes:read") && (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                <CalendarClock className="h-4 w-4" />
                待安排补课
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex items-end justify-between">
                <div>
                  <div className="text-3xl font-semibold">
                    {pendingRemedial}
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {pendingRemedial > 0 ? "请尽快处理" : "暂无待办"}
                  </p>
                </div>
                <Button variant="outline" size="sm" onClick={goRemedials}>去处理</Button>
              </div>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <Bell className="h-4 w-4" />
              站内消息
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex items-end justify-between">
              <div>
                <div className="text-3xl font-semibold">{unreadCount}</div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {unreadCount > 0 ? "条未读消息" : "暂无未读"}
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={goNotifications}>查看</Button>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
