import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { previewOrderRefund } from "@/services/finance.service";
import { canAccessCampus } from "@/lib/campus-scope";
import { prisma } from "@/lib/prisma";
import { success, error, notFound } from "@/lib/api-response";

/** GET /api/refunds/order/preview?orderId=xxx — 整单退费理论值预览 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const orderId = request.nextUrl.searchParams.get("orderId");
    if (!orderId) return error("VALIDATION_ERROR", "缺少 orderId");

    // 行级权限：仅本校区或超管
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: { campusId: true },
    });
    if (!order) return notFound("订单不存在");
    if (!canAccessCampus(ctx, order.campusId)) {
      return error("FORBIDDEN", "无权访问其他校区的订单", 403);
    }

    const data = await previewOrderRefund(orderId, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(data);
  } catch (e) {
    const message = e instanceof Error ? e.message : "预览整单退费失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

// preview 用 orders:read（最宽松）：所有能看订单的角色都能查看金额预览
// 实际发起 POST 用 orders:write（销售/校管/前台/超管），财务负责审批
export const GET = withAuth(handleGet, { permission: "orders:read" });
