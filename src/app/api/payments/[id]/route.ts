import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { simulatePaymentSuccess } from "@/services/finance.service";
import { success, error } from "@/lib/api-response";
import { getDataScope } from "@/lib/data-scope";
import { canAccessCampus } from "@/lib/campus-scope";
import { prisma } from "@/lib/prisma";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/payments/[id] — 模拟支付成功（开发用） */
async function handlePost(_request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;

    // 行级权限检查：校区级角色只能操作本校区的支付单
    const scope = getDataScope(ctx);
    if (scope === "campus") {
      const payment = await prisma.payment.findUnique({
        where: { id },
        include: {
          order: { select: { campusId: true } },
          deposit: { select: { campusId: true } },
        },
      });
      if (!payment) return error("NOT_FOUND", "支付单不存在", 404);
      const paymentCampusId = payment.order?.campusId || payment.deposit?.campusId;
      if (paymentCampusId && !canAccessCampus(ctx, paymentCampusId)) {
        return error("FORBIDDEN", "无权操作其他校区的支付单", 403);
      }
    }

    const result = await simulatePaymentSuccess(id, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "支付确认失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "finance:write" });
