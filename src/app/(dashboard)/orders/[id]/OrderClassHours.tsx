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

// 双账户范围的「账户池」口径（本单购买 + 该生账户池余额）
type AccountPool = {
  rootCategoryId: string;
  accountType: string;
  orderPurchased: number;       // 本单购买课时（OrderItemPeriod 精确、订单专属）
  poolPeriod: number;           // 该生该账户池总课时
  poolPeriodRemains: number;    // 该生该账户池剩余课时
  poolTuitionRemains: number;   // 该生该账户池剩余学费（分）
};

// 账户类型标签(client-safe;不从 server-only 的 lib/account-type 引,避免 prisma 进 client bundle)
const ACCOUNT_LABEL: Record<string, string> = { regular: "正规课", holiday: "假期课" };
const ACCOUNT_ORDER = ["regular", "holiday"];

/**
 * 课时账户渲染：
 * - 现行体系（双账户范围）按【账户池】口径：本单购买 + 该生账户池余额（与选班/排课同口径）。
 *   ⚠️ 旧系统年课激活时把课时挪到 order_id=NULL 游离钱包，订单绑定钱包常为 0/0 占位甚至缺失，
 *   故订单页不再按 orderId 显示，改显示学生账户池真实余额（详见 order-query.service.ts 注释）。
 * - 历史课程（accountType=null，范围外）保持逐条显示（orderId 绑定的 ClassHour）。
 * 仅渲染分组内容(不含外层 Card)，由调用方控制容器。
 */
export function ClassHourAccountGroups({
  classHours,
  accountPools = [],
  unpaid = false,
}: {
  classHours: CH[];
  accountPools?: AccountPool[];
  /** 订单未支付（status<5）：账户池余额按学生维度聚合、可能"借显"该生其他已支付订单的课时，
   *  在未支付订单页需加说明，避免误读为"本单已发课时"。 */
  unpaid?: boolean;
}) {
  const pools = [...accountPools].sort(
    (a, b) => ACCOUNT_ORDER.indexOf(a.accountType) - ACCOUNT_ORDER.indexOf(b.accountType),
  );
  // 范围外历史课程逐条（双账户范围的占位 ClassHour 已由账户池替代，不再逐条展示）
  const legacyRows = classHours.filter((ch) => ch.accountType == null);

  return (
    <div className="space-y-3">
      {unpaid && pools.length > 0 && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-400">
          本单尚未支付，本单课时将在支付后发放；下方为该生既有账户池余额，非本单发放。
        </p>
      )}
      {pools.map((p) => (
        <div key={`${p.rootCategoryId}|${p.accountType}`} className="space-y-1.5">
          <div className="flex items-center justify-between">
            <Badge variant={p.accountType === "regular" ? "default" : "secondary"}>
              {ACCOUNT_LABEL[p.accountType] ?? p.accountType}
            </Badge>
            <span className="text-sm font-medium">本单购买 {p.orderPurchased} 课时</span>
          </div>
          <div className="rounded-md bg-muted/50 px-3 py-2 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">该生{ACCOUNT_LABEL[p.accountType] ?? p.accountType}账户余额</span>
              <span>
                剩 {p.poolPeriodRemains} / {p.poolPeriod} 课时 · {formatMoney(p.poolTuitionRemains)}
              </span>
            </div>
          </div>
        </div>
      ))}

      {legacyRows.length > 0 && (
        <div className="space-y-1.5">
          {legacyRows.map((ch) => (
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
      )}
    </div>
  );
}
