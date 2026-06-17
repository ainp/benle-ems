"use client";

import { Badge } from "@/components/ui/badge";
import { formatMoney } from "@/lib/money";

type CH = {
  id: string;
  period: number;
  periodRemains: number;
  tuition: number;
  tuitionRemains: number;
  accountType: string | null;
};

// 账户类型标签(client-safe;不从 server-only 的 lib/account-type 引,避免 prisma 进 client bundle)
const ACCOUNT_LABEL: Record<string, string> = { regular: "正规课", holiday: "假期课" };
const GROUP_ORDER = ["regular", "holiday", "_legacy"];

/**
 * 课时账户分组渲染：现行体系按「正规课/假期课」账户分组(徽标 + 小计);历史课程逐条。
 * 仅渲染分组内容(不含外层 Card),由调用方控制容器 — 支付信息卡内嵌 + 独立卡两处复用。
 */
export function ClassHourAccountGroups({ classHours }: { classHours: CH[] }) {
  const groups = new Map<string, CH[]>();
  for (const ch of classHours) {
    const key = ch.accountType ?? "_legacy";
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(ch);
  }
  const entries = [...groups.entries()].sort(
    (a, b) => GROUP_ORDER.indexOf(a[0]) - GROUP_ORDER.indexOf(b[0]),
  );

  return (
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
  );
}
