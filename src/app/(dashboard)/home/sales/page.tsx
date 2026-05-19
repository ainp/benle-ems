"use client";

import { useRouter } from "next/navigation";
import { Megaphone, Network, ShoppingCart, UserPlus } from "lucide-react";
import { HomeHeader } from "@/components/home/home-header";
import { StatCard } from "@/components/reports";
import { DonutProgress, ActionGrid, DataList } from "@/components/home/widgets";
import { placeholderKpis } from "@/components/home/placeholders";
import { useHomeSummary } from "@/hooks/use-home-summary";

/** 销售首页：个人业绩视角（本月业绩进度 + 线索分桶 + 续费提醒 + 学员动态） */
export default function SalesHomePage() {
  const router = useRouter();
  const { data, loading } = useHomeSummary("sales");

  return (
    <div className="space-y-6 p-6">
      <HomeHeader />

      <div className="grid gap-4 lg:grid-cols-[1fr_2fr]">
        <DonutProgress
          title="本月签单进度"
          value={data?.progress.achievedYuan ?? 0}
          target={data?.progress.targetYuan ?? 50000}
          unit="元"
          formatValue={(v) => v.toLocaleString()}
          loading={loading}
          hint="月目标默认 ¥50,000，按 sellerId 过滤本月已支付订单"
        />
        <div className="grid gap-4 sm:grid-cols-3">
          {(data?.kpis ?? placeholderKpis(3)).map((kpi, idx) => (
            <StatCard
              key={idx}
              label={kpi.label}
              value={kpi.value}
              unit={kpi.unit}
              hint={kpi.hint}
              loading={loading}
            />
          ))}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="待跟进" value={data?.leadBuckets.followUp ?? 0} unit="条" hint="超 SLA 或显式未跟进" loading={loading} onClick={() => router.push("/marketing")} />
        <StatCard label="今日新增" value={data?.leadBuckets.todayContact ?? 0} unit="条" hint="今日新进线索" loading={loading} onClick={() => router.push("/marketing")} />
        <StatCard label="跟进超期" value={data?.leadBuckets.weekDue ?? 0} unit="条" hint="跟进中超 SLA" loading={loading} onClick={() => router.push("/marketing")} />
        <StatCard label="本月已签约" value={data?.leadBuckets.signed ?? 0} unit="单" hint="招新+续费" loading={loading} onClick={() => router.push("/orders")} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <DataList
          title="续费提醒"
          items={(data?.renewalReminders ?? []).map((r) => ({
            ...r,
            onClick: r.href ? () => router.push(r.href!) : undefined,
          }))}
          emptyText="60-90 天内无可联系续费学员"
          loading={loading}
        />
        <DataList
          title="近 7 天学员订单"
          items={(data?.myStudents ?? []).map((s) => ({
            ...s,
            onClick: s.href ? () => router.push(s.href!) : undefined,
          }))}
          emptyText="近 7 天无新订单"
          loading={loading}
        />
      </div>

      <ActionGrid
        title="快捷入口"
        items={[
          { label: "新增线索", icon: Megaphone, onClick: () => router.push("/marketing") },
          { label: "新增学员", icon: UserPlus, onClick: () => router.push("/students") },
          { label: "新建订单", icon: ShoppingCart, onClick: () => router.push("/orders/create") },
          { label: "校英查询", icon: Network, onClick: () => router.push("/schoolin") },
        ]}
      />
    </div>
  );
}
