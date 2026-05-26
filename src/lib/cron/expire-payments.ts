/**
 * 二维码过期 + 24h 订单超时 cron
 *
 * 两个独立任务：
 * 1. 过期支付单 → status=0 且 expireTime < now() → status=30（已关闭）
 *    - 跳过 reviewStatus=1 的待审核 / 待对账支付单（财务可能正在审）
 *    - 用户可重新点"去支付"生成新支付单
 * 2. 24h 未支付订单 → cancelOrder(reasonCode=payment_timeout)
 *    - 仅 Order.status=0 才扫（status=5 不动 — 客户已扣款，要走对账或退款）
 *    - cancelOrder 内置课时消耗守卫：消耗过的订单跳过（warn 提示走退款）
 *
 * 三方 closeOrder：cancelOrder 内已 best-effort 调用，cron 这里不重复
 */

import { prisma } from "@/lib/prisma";
import { isPhase2GloballyEnabled, isPhase2EnabledForCampus } from "@/lib/feature-flags";
import { runWithRlsBypass } from "@/lib/prisma-rls-context";
// cancelOrder 用动态 import：避免静态依赖 wechat-pay/alipay 把 Node 内置模块拉进
// instrumentation 链路（lessons.md #109）。cron 内部调用，运行时才加载。

const TIMEOUT_HOURS = Number(process.env.ORDER_PAYMENT_TIMEOUT_HOURS ?? "24");

// 系统级 cron：无 withAuth → 无 ALS 上下文。整个 body 包 runWithRlsBypass：
//   ① 内部跨 org 扫 payment/order 查询需「看全部」（RLS 开启后无 bypass 会被隔离成 0 行）；
//   ② 调用的 cancelOrder（2A 已收敛 runScopedTx）在 RLS 开启且无上下文时会 fail-closed 抛错。
// flag-off 下 runWithRlsBypass 为 no-op（runScopedTx 退化普通事务），行为不变。
export async function expireOverduePayments(): Promise<void> {
  return runWithRlsBypass(() => expireOverduePaymentsImpl());
}

async function expireOverduePaymentsImpl(): Promise<void> {
  if (!isPhase2GloballyEnabled()) return;

  const now = new Date();
  const orderTimeoutThreshold = new Date(now.getTime() - TIMEOUT_HOURS * 3600 * 1000);

  // === 任务 1：过期支付单关闭 ===
  const expired = await prisma.payment.findMany({
    where: {
      status: 0,
      expireTime: { lt: now },
      // 待审核 / 待对账（reviewStatus=1）不动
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
  // 仅扫 status=0（status=5 表示客户已扣款，必须走人工对账或退款流程）
  const staleOrders = await prisma.order.findMany({
    where: {
      status: 0,
      approvalStatus: { not: 1 },
      createdAt: { lt: orderTimeoutThreshold },
      deletedAt: null,
    },
    select: { id: true, no: true, campusId: true },
  });

  let cancelledCount = 0;
  let skippedConsumedCount = 0;
  // 仅当有候选订单时才动态加载 cancelOrder（避免空跑也加载 wechat-pay 重模块）
  const eligible = staleOrders.filter((o) => isPhase2EnabledForCampus(o.campusId));
  if (eligible.length === 0) return;
  const { cancelOrder } = await import("@/services/order-query.service");

  for (const o of eligible) {
    try {
      await cancelOrder(
        o.id,
        {
          reasonCode: "payment_timeout",
          reason: `[系统] 订单创建超过 ${TIMEOUT_HOURS} 小时未完成支付，自动关闭`,
        },
        // 系统级 cron 跨 org 遍历，无具体用户 ctx，按"看全部"放行（与 M2.5 批 2 CancelOrderContext 注释一致）
        { operatorId: null, orgScope: { orgIds: [], orgScopeAll: true } },
      );
      cancelledCount++;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes("已开始上课")) {
        skippedConsumedCount++;
        console.warn(`[cron:expire-payments] 跳过 ${o.no}：已消耗课时，建议人工走退款`);
      } else {
        console.warn(`[cron:expire-payments] 自动取消 ${o.no} 失败:`, msg);
      }
    }
  }
  if (cancelledCount > 0) {
    console.log(`[cron:expire-payments] 自动取消 ${cancelledCount} 张超时订单（${TIMEOUT_HOURS}h）`);
  }
  if (skippedConsumedCount > 0) {
    console.log(`[cron:expire-payments] 因课时已消耗跳过 ${skippedConsumedCount} 张订单（需人工退款）`);
  }
}
