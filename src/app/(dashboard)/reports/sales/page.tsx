"use client";

import { useEffect, useState, useCallback } from "react";
import { Bell, Calendar, TrendingUp, UserPlus } from "lucide-react";
import { StatCard } from "@/components/reports";
import { useCampusStore } from "@/hooks/use-campus";

interface SalesDashboard {
  unfollowedTotal: number;
  newLeadsToday: number;
  visitsToday: number;
  visitsThisMonth: number;
  monthRevenue: { newCount: number; newAmount: number; renewCount: number; renewAmount: number };
}

const yuan = (cents: number) => `¥${(cents / 100).toLocaleString("zh-CN", { maximumFractionDigits: 2 })}`;

export default function SalesDashboardPage() {
  const { campusId } = useCampusStore();
  const [data, setData] = useState<SalesDashboard | null>(null);
  const [loading, setLoading] = useState(true);

  const query = campusId ? `?campusId=${campusId}` : "";

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch(`/api/reports/sales/dashboard${query}`);
      const json = await r.json();
      if (json.success) setData(json.data);
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => { load(); }, [load]);

  const mr = data?.monthRevenue;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">销售工作台</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          sales 角色仅看自己名下数据；管理层可看全部
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="待跟进线索"
          value={data ? data.unfollowedTotal : "—"}
          hint="超 SLA 未首触/续触/显式 0"
          icon={Bell}
          loading={loading}
        />
        <StatCard label="今日新增" value={data ? data.newLeadsToday : "—"} hint="今日 00:00 起" icon={UserPlus} loading={loading} />
        <StatCard label="今日到访" value={data ? data.visitsToday : "—"} hint={data ? `本月累计 ${data.visitsThisMonth}` : ""} icon={Calendar} loading={loading} />
        <StatCard
          label="本月业绩"
          value={mr ? yuan(mr.newAmount + mr.renewAmount) : "—"}
          hint={mr ? `招新 ${mr.newCount} 单 / 续费 ${mr.renewCount} 单` : ""}
          icon={TrendingUp}
          loading={loading}
        />
      </div>

      {mr && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-md border p-4 space-y-1">
            <p className="text-xs text-muted-foreground">招新业绩</p>
            <p className="text-2xl font-semibold tabular-nums">{yuan(mr.newAmount)}</p>
            <p className="text-xs text-muted-foreground">{mr.newCount} 单 / 客单价 {mr.newCount > 0 ? yuan(Math.round(mr.newAmount / mr.newCount)) : "—"}</p>
          </div>
          <div className="rounded-md border p-4 space-y-1">
            <p className="text-xs text-muted-foreground">续费业绩</p>
            <p className="text-2xl font-semibold tabular-nums">{yuan(mr.renewAmount)}</p>
            <p className="text-xs text-muted-foreground">{mr.renewCount} 单 / 客单价 {mr.renewCount > 0 ? yuan(Math.round(mr.renewAmount / mr.renewCount)) : "—"}</p>
          </div>
        </div>
      )}
    </div>
  );
}
