/**
 * 撤销窗口过期释放 cron（Phase 2 阶段 3）
 *
 * 每 1 分钟扫描：
 *   pendingReleaseAt + 15 分钟 < now() → 真正释放副作用
 *   - Coupon: status=1 + 清空 orderId/dealTime/pendingReleaseAt
 *   - PromotionCode: status=1 + 清空 orderId/studentId/dealTime/pendingReleaseAt
 *   - Deposit: status=1 + 清空 appliedOrderId/appliedAt/pendingReleaseAt
 *   - Payment: 仅清 pendingReleaseAt（status 已经是 30）
 *
 * 注意：本 cron 不区分校区灰度（一旦写了 pendingReleaseAt，必须按时释放）
 */

import { UNDO_CANCEL_WINDOW_MINUTES } from "@/lib/cancel-window";
import { runWithRlsBypass, runScopedTx } from "@/lib/prisma-rls-context";

export async function releasePending(): Promise<void> {
  const cutoff = new Date(Date.now() - UNDO_CANCEL_WINDOW_MINUTES * 60 * 1000);

  // M2.6 阶段 3：cron 无请求级 RLS 上下文 → 须显式 runWithRlsBypass（否则 flag-on 时 runScopedTx fail-closed 抛错）；
  // 全库释放 pending（跨 org）。原数组事务收敛为 runScopedTx 顺序 tx.xx（单事务原子，且避免数组事务
  // 每个 op 经扩展 hook 各偷连接破坏原子性 — 阶段 2.5 挂 withRlsInjection 的前提）。
  const { c, pc, dep, pay } = await runWithRlsBypass(() =>
    runScopedTx(async (tx) => {
      const c = await tx.coupon.updateMany({
        where: { pendingReleaseAt: { lte: cutoff } },
        data: { status: 1, orderId: null, dealTime: null, pendingReleaseAt: null },
      });
      const pc = await tx.promotionCode.updateMany({
        where: { pendingReleaseAt: { lte: cutoff } },
        data: { status: 1, orderId: null, studentId: null, dealTime: null, pendingReleaseAt: null },
      });
      const dep = await tx.deposit.updateMany({
        where: { pendingReleaseAt: { lte: cutoff }, status: 2 },
        data: { status: 1, appliedOrderId: null, appliedAt: null, pendingReleaseAt: null },
      });
      const pay = await tx.payment.updateMany({
        where: { pendingReleaseAt: { lte: cutoff } },
        data: { pendingReleaseAt: null }, // status 维持 30
      });
      return { c, pc, dep, pay };
    }),
  );

  const total = c.count + pc.count + dep.count + pay.count;
  if (total > 0) {
    console.log(
      `[cron:release-pending] 释放 coupons=${c.count} promotionCodes=${pc.count} deposits=${dep.count} payments=${pay.count}`,
    );
  }
}
