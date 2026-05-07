"use client";

/**
 * 在途资金看板（Order.status=5 汇总）
 * 客户已支付但财务未对账：offline 凭证待审核 / 微信支付宝 T+1 结算中
 */

import { useEffect, useState, useCallback } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Hourglass } from "lucide-react";
import { formatMoney } from "@/lib/money";
import { PAY_METHOD_LABEL } from "./finance-types";

interface MethodGroup {
  count: number;
  amount: number;
  oldestPayTime: string | null;
}

interface InFlightSummary {
  total: { count: number; amount: number };
  byMethod: Record<string, MethodGroup>;
}

/**
 * @param refreshKey 父组件递增此值触发重新拉取（财务对账完成后立即刷新）
 */
export function InFlightCard({ campusId, refreshKey = 0 }: { campusId: string | null | undefined; refreshKey?: number }) {
  const [data, setData] = useState<InFlightSummary | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!campusId) return;
    setLoading(true);
    try {
      const r = await fetch(`/api/finance/in-flight?campusId=${campusId}`);
      const j = await r.json();
      if (j.success) setData(j.data);
    } finally {
      setLoading(false);
    }
  }, [campusId]);

  useEffect(() => { load(); }, [load, refreshKey]);

  if (loading) return <p className="text-sm text-muted-foreground">加载在途资金...</p>;
  if (!data) return null;
  if (data.total.count === 0) return null;

  return (
    <Card className="border-amber-300 bg-amber-50/50">
      <CardHeader className="pb-3">
        <CardTitle className="text-base flex items-center gap-2 text-amber-900">
          <Hourglass className="h-4 w-4" />
          在途资金（已支付待对账）
          <span className="ml-auto text-sm font-normal text-amber-800">
            合计 {data.total.count} 单 / <span className="font-semibold">{formatMoney(data.total.amount)}</span>
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-3 gap-3 text-sm">
          {(["offline", "wechat", "alipay"] as const).map((pm) => {
            const g = data.byMethod[pm];
            if (!g || g.count === 0) {
              return (
                <div key={pm} className="rounded border border-dashed border-amber-200 p-2 text-center text-muted-foreground">
                  {PAY_METHOD_LABEL[pm]}：无
                </div>
              );
            }
            return (
              <div key={pm} className="rounded bg-white border border-amber-200 p-2">
                <div className="text-xs text-muted-foreground">{PAY_METHOD_LABEL[pm]}</div>
                <div className="font-semibold text-amber-900">{formatMoney(g.amount)}</div>
                <div className="text-xs text-muted-foreground">
                  {g.count} 单
                  {g.oldestPayTime && (
                    <span className="ml-1">
                      · 最早 {new Date(g.oldestPayTime).toLocaleDateString("zh-CN")}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}
