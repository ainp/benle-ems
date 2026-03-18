import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { confirmRefund } from "@/services/finance.service";
import { success, error } from "@/lib/api-response";
import { getDataScope } from "@/lib/data-scope";
import { prisma } from "@/lib/prisma";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/refunds/[id] — 确认退款成功 */
async function handlePost(_request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;

    // 行级权限检查：校区级角色只能操作本校区的退款
    const scope = getDataScope(ctx);
    if (scope === "campus") {
      const refund = await prisma.refund.findUnique({
        where: { id },
        include: { payment: { include: { order: { select: { campusId: true } } } } },
      });
      if (!refund) return error("NOT_FOUND", "退款记录不存在", 404);
      if (refund.payment.order.campusId !== ctx.campusIds[0]) {
        return error("FORBIDDEN", "无权操作其他校区的退款", 403);
      }
    }

    const result = await confirmRefund(id);
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "退款确认失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "finance:write" });
