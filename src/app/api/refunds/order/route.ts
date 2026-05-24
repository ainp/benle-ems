import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { createOrderRefundRequest } from "@/services/finance.service";
import { createOrderRefundSchema } from "@/schemas/finance";
import { canAccessCampus } from "@/lib/campus-scope";
import { prisma } from "@/lib/prisma";
import { success, error, notFound } from "@/lib/api-response";

/** POST /api/refunds/order — 创建整单退费申请 */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createOrderRefundSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    // 行级权限
    const order = await prisma.order.findUnique({
      where: { id: parsed.data.orderId },
      select: { campusId: true },
    });
    if (!order) return notFound("订单不存在");
    if (!canAccessCampus(ctx, order.campusId)) {
      return error("FORBIDDEN", "无权操作其他校区的订单", 403);
    }

    const refund = await createOrderRefundRequest(parsed.data, {
      userId: ctx.userId,
      isSuperAdmin: ctx.isSuperAdmin,
      roles: ctx.roles,
      orgScope: { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll },
    });
    return success(refund);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建整单退费失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

// 整单退费发起权限：与 cancelOrder 一致（销售/校管/前台/超管），财务负责审批
export const POST = withAuth(handlePost, { permission: "orders:write" });
