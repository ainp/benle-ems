"use client";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { formatMoney } from "@/lib/money";
import type { OrderDetail } from "./types";

// 账户类型标签(client-safe;不从 server-only 的 lib/account-type 引,避免 prisma 进 client bundle)
const ACCOUNT_LABEL: Record<string, string> = { regular: "正规课", holiday: "假期课" };

// 订单课时账户卡片：现行体系按「正规课/假期课」账户分组 + 小计；历史课程保持逐条
export function OrderClassHours({ order }: { order: OrderDetail }) {
  const chs = order.classHours;

  // 按 accountType 分组(regular/holiday 现行;null 历史归 _legacy)
  const groups = new Map<string, OrderDetail["classHours"]>();
  for (const ch of chs) {
    const key = ch.accountType ?? "_legacy";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(ch);
  }
  // 正规在前、假期次之、历史最后
  const order_ = ["regular", "holiday", "_legacy"];
  const entries = [...groups.entries()].sort((a, b) => order_.indexOf(a[0]) - order_.indexOf(b[0]));

  return (
    <Card>
      <CardHeader><CardTitle className="text-base">课时账户</CardTitle></CardHeader>
      <CardContent>
        {chs.length === 0 ? (
          <p className="text-sm text-muted-foreground">无课时记录</p>
        ) : (
          <div className="space-y-3">
            {entries.map(([key, list]) => {
              const totalRemains = list.reduce((s, c) => s + c.periodRemains, 0);
              const total = list.reduce((s, c) => s + c.period, 0);
              const tuitionRemains = list.reduce((s, c) => s + c.tuitionRemains, 0);
              const isDual = key !== "_legacy";
              return (
                <div key={key} className="space-y-1.5">
                  {isDual && (
                    <div className="flex items-center justify-between">
                      <Badge variant={key === "regular" ? "default" : "secondary"}>
                        {ACCOUNT_LABEL[key] ?? key}账户
                      </Badge>
                      <span className="text-sm font-medium">
                        剩 {totalRemains} / {total} 课时 · {formatMoney(tuitionRemains)}
                      </span>
                    </div>
                  )}
                  {list.map((ch) => (
                    <div key={ch.id} className="rounded-md bg-muted/50 px-3 py-2 text-sm">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">课时</span>
                        <span>{ch.periodRemains} / {ch.period}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">学费</span>
                        <span>{formatMoney(ch.tuitionRemains)} / {formatMoney(ch.tuition)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
