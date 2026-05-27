import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { runWithRlsBypass, runScopedTx } from "@/lib/prisma-rls-context";
import { success, error } from "@/lib/api-response";

/**
 * POST /api/admin/backfill-order-status-40
 * 一次性数据迁移：把 status=10 但所有 OrderItemPeriod.refundedAt 已设的订单回填到 status=40
 * 适配新引入的「已退费」终态。仅 super_admin / campus_admin 可调。
 */
async function handlePost(_req: NextRequest, ctx: AuthContext) {
  try {
    // 找出所有 status=10 且至少有一个 period 的订单
    const candidates = await prisma.order.findMany({
      where: { status: 10, deletedAt: null },
      select: {
        id: true,
        no: true,
        items: { select: { periods: { select: { id: true, refundedAt: true } } } },
        payment: {
          select: {
            refunds: { select: { refundType: true, approvalStatus: true } },
          },
        },
      },
    });

    const toUpdate: Array<{ id: string; no: string; reasonCode: string }> = [];
    for (const o of candidates) {
      const allPeriods = o.items.flatMap((it) => it.periods);
      if (allPeriods.length === 0) continue;
      const allRefunded = allPeriods.every((p) => p.refundedAt !== null);
      if (!allRefunded) continue;
      const hasFullOrderRefund = o.payment?.refunds.some(
        (r) => r.refundType === 3 && r.approvalStatus === 1,
      );
      toUpdate.push({
        id: o.id,
        no: o.no,
        reasonCode: hasFullOrderRefund ? "order_full_refund" : "period_refund_full",
      });
    }

    const results: Array<{ no: string; reasonCode: string }> = [];
    for (const ord of toUpdate) {
      await runScopedTx(async (tx) => {
        await tx.order.update({ where: { id: ord.id }, data: { status: 40 } });
        await tx.orderStatusLog.create({
          data: {
            orderId: ord.id,
            fromStatus: 10,
            toStatus: 40,
            reasonCode: ord.reasonCode,
            reason: "数据修复：全期退完订单回填到 status=40",
            operatorId: ctx.userId,
            metadata: { backfill: true, source: "backfill-order-status-40" },
          },
        });
      });
      results.push({ no: ord.no, reasonCode: ord.reasonCode });
    }

    return success({
      scanned: candidates.length,
      updated: results.length,
      orders: results,
    });
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "迁移失败", 500);
  }
}

// M2.6 阶段 3：全 org 一次性回填迁移 → 整 handler 显式 runWithRlsBypass（顶层 findMany 扫全库 + 逐单 runScopedTx）。
export const POST = withAuth(
  (req: NextRequest, ctx: AuthContext) => runWithRlsBypass(() => handlePost(req, ctx)),
  { permission: "settings:write" },
);
