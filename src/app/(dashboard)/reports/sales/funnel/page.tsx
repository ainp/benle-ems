"use client";

import { useEffect, useState, useCallback } from "react";
import { FunnelChart } from "@/components/reports";
import { useCampusStore } from "@/hooks/use-campus";

interface Stage { stage: number; label: string; count: number; }

export default function LeadFunnelPage() {
  const { campusId } = useCampusStore();
  const [data, setData] = useState<Stage[]>([]);
  const [loading, setLoading] = useState(true);

  const query = campusId ? `?campusId=${campusId}` : "";

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch(`/api/reports/sales/funnel${query}`);
      const json = await r.json();
      if (json.success) setData(json.data);
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => { load(); }, [load]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">线索漏斗</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Lead.followUpProgress 8 阶段分布 + 相邻阶段转化率
        </p>
      </div>

      <FunnelChart
        data={data.map((s) => ({ label: s.label, value: s.count }))}
        showRate
        loading={loading}
      />
    </div>
  );
}
