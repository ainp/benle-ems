/**
 * 二维码过期 + 24h 订单超时 cron（Phase 2 阶段 1）
 *
 * 两个独立任务：
 * 1. 过期支付单 → status=0 且 expireTime < now() → status=30（已关闭）
 *    用户可重新点"去支付"生成新支付单
 * 2. 24h 未支付订单 → cancelOrder(reasonCode=payment_timeout)
 *    阈值由 env ORDER_PAYMENT_TIMEOUT_HOURS 控制（默认 24）
 *
 * 不主动调三方 closeOrder：
 * - 微信/支付宝二维码自身会过期（微信 2h，支付宝默认 1-2h）
 * - DB status=30 后用户也付不进来
 * - Phase 2.x 后续可加 closeOrder 调用
 */

import { prisma } from "@/lib/prisma";
import { cancelOrder } from "@/services/order-query.service";
import { isPhase2GloballyEnabled, isPhase2EnabledForCampus } from "@/lib/feature-flags";

const TIMEOUT_HOURS = Number(process.env.ORDER_PAYMENT_TIMEOUT_HOURS ?? "24");

export async function expireOverduePayments(): Promise<void> {
  if (!isPhase2GloballyEnabled()) return;

  const now = new Date();
  const orderTimeoutThreshold = new Date(now.getTime() - TIMEOUT_HOURS * 3600 * 1000);

  // === 任务 1：过期支付单关闭 ===
  // 仅关闭活跃的待支付支付单（reviewStatus 不是待审核）
  const expired = await prisma.payment.findMany({
    where: {
      status: 0,
      expireTime: { lt: now },
      // 待审核线下凭证不动（财务可能正在审）
      reviewStatus: { not: 1 },
    },
    select: { id: true },
  });

  if (expired.length > 0) {
    await prisma.payment.updateMany({
      where: { id: { in: expired.map((p) => p.id) } },
      data: { status: 30 },
    });
    console.log(`[cron:expire-payments] 关闭 ${expired.length} 张过期支付单`);
  }

  // === 任务 2：24h 未支付订单整单取消 ===
  // 找出活动订单（含 campusId 用于灰度判断）
  const staleOrders = await prisma.order.findMany({
    where: {
      status: 0,
      // 不在审批中（避免审批人正在看时 cancel）
      approvalStatus: { not: 1 },
      createdAt: { lt: orderTimeoutThreshold },
      deletedAt: null,
    },
    select: { id: true, no: true, campusId: true },
  });

  let cancelledCount = 0;
  for (const o of staleOrders) {
    // 灰度：仅白名单校区走 Phase 2 自动取消
    if (!isPhase2EnabledForCampus(o.campusId)) continue;
    try {
      await cancelOrder(
        o.id,
        {
          reasonCode: "payment_timeout",
          reason: `[系统] 订单创建超过 ${TIMEOUT_HOURS} 小时未完成支付，自动关闭`,
        },
        { operatorId: null },
      );
      cancelledCount++;
    } catch (e) {
      // 单单失败不阻塞其他单（如订单进入了其他状态）
      console.warn(`[cron:expire-payments] 自动取消 ${o.no} 失败:`, e);
    }
  }
  if (cancelledCount > 0) {
    console.log(`[cron:expire-payments] 自动取消 ${cancelledCount} 张超时订单（${TIMEOUT_HOURS}h）`);
  }
}
