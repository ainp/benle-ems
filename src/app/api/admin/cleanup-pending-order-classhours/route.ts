import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { runWithRlsBypass, runScopedTx } from "@/lib/prisma-rls-context";
import { success, serverError } from "@/lib/api-response";

/**
 * POST /api/admin/cleanup-pending-order-classhours
 *
 * 一次性数据修复（lessons #135）：
 * 历史版本 createOrder 时立即生成 ClassHour，造成「status=0 待支付订单课时已到账」
 * 的语义矛盾。新版本入账时机推迟到 Order.status 推到 5（凭证已提交 / 渠道方已确认）。
 * 本接口清理存量：把 status=0 订单上未消耗的 ClassHour + Ledger 删除。
 *
 * 守卫：仅清理 periodRemains == period 的课时（未消耗）；任何消耗痕迹一律跳过并记入 skipped。
 * 权限：super_admin / campus_admin。
 */
async function handlePost(_req: NextRequest, ctx: AuthContext) {
  try {
    const candidates = await prisma.order.findMany({
      where: { status: 0, deletedAt: null },
      select: {
        id: true,
        no: true,
        classHours: {
          select: { id: true, period: true, periodRemains: true },
        },
      },
    });

    const cleaned: Array<{ no: string; recycled: number }> = [];
    const skipped: Array<{ no: string; reason: string }> = [];
    let ordersWithClassHours = 0;

    for (const o of candidates) {
      if (o.classHours.length === 0) continue;
      ordersWithClassHours += 1;

      const consumed = o.classHours.filter((ch) => ch.periodRemains < ch.period);
      if (consumed.length > 0) {
        skipped.push({
          no: o.no,
          reason: `${consumed.length} 节课时已消耗，不能机械清理`,
        });
        continue;
      }

      const ids = o.classHours.map((ch) => ch.id);
      const result = await runScopedTx(async (tx) => {
        await tx.classHourLedger.deleteMany({
          where: { classHourId: { in: ids } },
        });
        const del = await tx.classHour.deleteMany({
          where: { id: { in: ids } },
        });
        await tx.orderStatusLog.create({
          data: {
            orderId: o.id,
            fromStatus: 0,
            toStatus: 0,
            reasonCode: "classhour_cleanup_pending_order",
            reason: "数据修复：删除 status=0 订单的提前生成课时（lessons #135）",
            operatorId: ctx.userId,
            metadata: {
              backfill: true,
              source: "cleanup-pending-order-classhours",
              recycled: del.count,
            },
          },
        });
        return { recycled: del.count };
      });
      // 事务外 push：事务回滚时不会污染响应（lessons #135 P0 修复）
      cleaned.push({ no: o.no, recycled: result.recycled });
    }

    return success({
      ordersWithClassHours,
      cleaned: cleaned.length,
      skipped: skipped.length,
      details: { cleaned, skipped },
    });
  } catch (e) {
    return serverError(e, "清理失败");
  }
}

// M2.6 阶段 3：全 org 一次性清理迁移 → 整 handler 显式 runWithRlsBypass（顶层 findMany 扫全库 + 逐单 runScopedTx）。
export const POST = withAuth(
  (req: NextRequest, ctx: AuthContext) => runWithRlsBypass(() => handlePost(req, ctx)),
  { permission: "settings:write" },
);
