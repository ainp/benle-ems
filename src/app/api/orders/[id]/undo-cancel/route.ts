import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { getOrderById, undoCancelOrder } from "@/services/order.service";
import { success, error, notFound } from "@/lib/api-response";
import { getDataScope } from "@/lib/data-scope";
import { canAccessCampus } from "@/lib/campus-scope";

type RouteParams = { params: Promise<{ id: string }> };

async function handlePost(_req: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const order = await getOrderById(id, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    if (!order) return notFound("订单不存在");

    // 行级权限：sales 仅能撤销自己的订单；campus_admin 仅本校区；super_admin 全部
    const scope = getDataScope(ctx);
    if (scope === "teacher") return error("FORBIDDEN", "教师角色无权操作", 403);
    if (scope === "campus" && !canAccessCampus(ctx, order.campusId)) {
      return error("FORBIDDEN", "无权操作其他校区的订单", 403);
    }
    if (scope === "sales" && order.sellerId !== ctx.userId) {
      return error("FORBIDDEN", "无权撤销其他顾问的订单", 403);
    }

    const result = await undoCancelOrder(id, {
      operatorId: ctx.userId,
      orgScope: { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll },
    });
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "撤销取消失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "orders:write" });
