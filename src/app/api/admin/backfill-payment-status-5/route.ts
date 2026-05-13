import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";

/**
 * POST /api/admin/backfill-payment-status-5
 * 一次性数据迁移：把第三方凭证「已提交待财务审核」的 Payment 从 status=0 回填到 status=5。
 * - 命中条件：payMethod='offline' AND status=0 AND reviewStatus=1
 * - 业务语义：客户已转账并上传凭证 → "已支付待对账"，与 Order.status=5 对齐
 * - 仅 super_admin / campus_admin 可调。
 */
async function handlePost(_req: NextRequest, _ctx: AuthContext) {
  try {
    const candidates = await prisma.payment.findMany({
      where: { payMethod: "offline", status: 0, reviewStatus: 1 },
      select: {
        id: true,
        no: true,
        orderId: true,
        depositId: true,
        bizType: true,
        subChannel: true,
      },
    });

    const updated: Array<{
      no: string;
      bizType: string;
      subChannel: string | null;
      orderId: string | null;
      depositId: string | null;
    }> = [];

    for (const p of candidates) {
      await prisma.payment.update({
        where: { id: p.id },
        data: { status: 5 },
      });
      updated.push({
        no: p.no,
        bizType: p.bizType,
        subChannel: p.subChannel,
        orderId: p.orderId,
        depositId: p.depositId,
      });
    }

    return success({
      scanned: candidates.length,
      updated: updated.length,
      payments: updated,
    });
  } catch (e) {
    return error(
      "INTERNAL_ERROR",
      e instanceof Error ? e.message : "迁移失败",
      500,
    );
  }
}

export const POST = withAuth(handlePost, { permission: "settings:write" });
