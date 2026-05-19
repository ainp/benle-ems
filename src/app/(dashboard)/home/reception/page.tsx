"use client";

import { useRouter } from "next/navigation";
import { CalendarClock, Megaphone, Network, ShoppingCart, UserPlus } from "lucide-react";
import { HomeHeader } from "@/components/home/home-header";
import { TodaySchedule, ActionGrid, DataList } from "@/components/home/widgets";
import { useHomeSummary } from "@/hooks/use-home-summary";

/** 前台首页：接待入口视角（快捷入口 + 今日校区课表） */
export default function ReceptionHomePage() {
  const router = useRouter();
  const { data, loading } = useHomeSummary("reception");

  return (
    <div className="space-y-6 p-6">
      <HomeHeader />

      <ActionGrid
        title="快捷入口"
        items={[
          { label: "新增线索", icon: Megaphone, onClick: () => router.push("/marketing") },
          { label: "新增学员", icon: UserPlus, onClick: () => router.push("/students") },
          { label: "新建订单", icon: ShoppingCart, onClick: () => router.push("/orders/create") },
          { label: "补课登记", icon: CalendarClock, onClick: () => router.push("/remedials") },
          { label: "校英查询", icon: Network, onClick: () => router.push("/schoolin") },
        ]}
        columns={5}
      />

      <TodaySchedule
        title="今日校区课表"
        items={(data?.todaySchedule ?? []).map((s) => ({
          ...s,
          onClick: s.href ? () => router.push(s.href!) : undefined,
        }))}
        loading={loading}
        emptyText="今日校区无课"
      />

      {data && data.recentVisits.length > 0 && (
        <DataList
          title="本日到访学员"
          items={data.recentVisits.map((v) => ({
            ...v,
            onClick: v.href ? () => router.push(v.href!) : undefined,
          }))}
          emptyText="暂无到访记录"
          loading={loading}
        />
      )}
    </div>
  );
}
