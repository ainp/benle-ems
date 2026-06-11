/**
 * P2-A 收款账户轮换纯算法（plan_payment_multi_merchant.md §13）。
 *
 * 与 DB / Prisma 解耦，便于单测。调用方（finance-payment.service.resolvePayeeAccount）
 * 负责构造「真实独立账户池」（credentialRef 非空 + status=1 + 同 org + 同 channel）与实收统计，
 * 仅在池 ≥ 2 时调用本函数做均衡选择；池 < 2 由调用方退化回 P1 本校账户（账实一致铁律 §11.2）。
 */

export interface RotationAccount {
  id: string;
  campusId: string;
  organizationId: string | null;
  credentialRef: string | null;
  weight: number | null;
  dailyLimitCents: number | null;
  monthlyLimitCents: number | null;
}

/** 各账户「实收在账」累计（分），用于实收最低优先 + 限额削峰 */
export interface AccountReceiptStats {
  dailyCents: number;
  monthlyCents: number;
}

export interface PickRotationOptions {
  /** 记账归属校区（order.campusId）；本校若有可用真实账户则优先自收（往来款最少） */
  bookingCampusId: string;
  /** 本次支付金额（分）；纳入限额判断 = 「已收 + 本次 > 限额」才剔除，避免单笔超额打爆限额 */
  amountCents: number;
}

/**
 * 账户收下本次金额后是否仍在当日/当月限额内（null 限额=不限）。
 * 单一真理源：轮换池筛选 + 人工指定校验都走它，避免「手动指定绕过限额」（Codex stop-review）。
 */
export function accountHasCapacity(
  account: Pick<RotationAccount, "dailyLimitCents" | "monthlyLimitCents">,
  stat: AccountReceiptStats,
  amountCents: number,
): boolean {
  const amount = Math.max(0, amountCents);
  if (account.dailyLimitCents != null && stat.dailyCents + amount > account.dailyLimitCents) return false;
  if (account.monthlyLimitCents != null && stat.monthlyCents + amount > account.monthlyLimitCents) return false;
  return true;
}

/**
 * 从真实独立账户池中选一个收款账户：
 *  1. 剔除「已收 + 本次金额 > 当日/当月限额」的账户（硬约束：单笔也不许越限）；
 *  2. 本校（bookingCampusId）有可用账户 → 优先自收（零往来款）；
 *  3. 否则按当月实收最低优先（削峰填谷），同额按人工权重 weight 降序。
 * 全部触限额返回 null（调用方必须明确失败，不得兜底绕过限额）。
 */
export function pickRotationAccount(
  pool: RotationAccount[],
  stats: Map<string, AccountReceiptStats>,
  opts: PickRotationOptions,
): RotationAccount | null {
  const statOf = (id: string): AccountReceiptStats => stats.get(id) ?? { dailyCents: 0, monthlyCents: 0 };
  const amount = Math.max(0, opts.amountCents);

  // 把本次金额纳入：若收下这笔会超过限额则不可用（而非「已达限额」才剔除，否则 99/100 限额仍能再收 50）
  const available = pool.filter((a) => accountHasCapacity(a, statOf(a.id), amount));
  if (available.length === 0) return null;

  // 本校优先自收（无跨法人往来款）
  const local = available.find((a) => a.campusId === opts.bookingCampusId);
  if (local) return local;

  // 实收最低优先 + 权重
  return [...available].sort((a, b) => {
    const ma = statOf(a.id).monthlyCents;
    const mb = statOf(b.id).monthlyCents;
    if (ma !== mb) return ma - mb;
    return (b.weight ?? 0) - (a.weight ?? 0);
  })[0];
}
