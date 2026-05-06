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

import { prisma } from "@/lib/prisma";
import { UNDO_CANCEL_WINDOW_MINUTES } from "@/services/order-query.service";

export async function releasePending(): Promise<void> {
  const cutoff = new Date(Date.now() - UNDO_CANCEL_WINDOW_MINUTES * 60 * 1000);

  const [c, pc, dep, pay] = await prisma.$transaction([
    prisma.coupon.updateMany({
      where: { pendingReleaseAt: { lte: cutoff } },
      data: { status: 1, orderId: null, dealTime: null, pendingReleaseAt: null },
    }),
    prisma.promotionCode.updateMany({
      where: { pendingReleaseAt: { lte: cutoff } },
      data: { status: 1, orderId: null, studentId: null, dealTime: null, pendingReleaseAt: null },
    }),
    prisma.deposit.updateMany({
      where: { pendingReleaseAt: { lte: cutoff }, status: 2 },
      data: { status: 1, appliedOrderId: null, appliedAt: null, pendingReleaseAt: null },
    }),
    prisma.payment.updateMany({
      where: { pendingReleaseAt: { lte: cutoff } },
      data: { pendingReleaseAt: null }, // status 维持 30
    }),
  ]);

  const total = c.count + pc.count + dep.count + pay.count;
  if (total > 0) {
    console.log(
      `[cron:release-pending] 释放 coupons=${c.count} promotionCodes=${pc.count} deposits=${dep.count} payments=${pay.count}`,
    );
  }
}
