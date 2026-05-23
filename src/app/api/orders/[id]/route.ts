import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { updateOrderSchema, resubmitOrderSchema, cancelOrderSchema } from "@/schemas/order";
import {
  getOrderById,
  updateOrder,
  cancelOrder,
  deleteOrder,
  resubmitOrder,
} from "@/services/order.service";
import { success, error, notFound } from "@/lib/api-response";
import { getDataScope } from "@/lib/data-scope";
import { canAccessCampus } from "@/lib/campus-scope";
import { isReasonAllowedForRoles } from "@/lib/order-cancel-reasons";
import { closePaymentChannels } from "@/lib/payment-channels";

type RouteParams = { params: Promise<{ id: string }> };

/** 检查当前用户是否有权访问该订单 */
function checkOrderAccess(order: { campusId: string; sellerId: string | null }, ctx: AuthContext): string | null {
  const scope = getDataScope(ctx);
  if (scope === "all") return null;
  if (scope === "teacher") return "教师角色无权访问订单";
  if (scope === "campus" && !canAccessCampus(ctx, order.campusId)) {
    return "无权访问其他校区的订单";
  }
  if (scope === "sales" && order.sellerId !== ctx.userId) {
    return "无权访问其他顾问的订单";
  }
  return null;
}

async function handleGet(_request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const order = await getOrderById(id, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    if (!order) return notFound("订单不存在");

    const denied = checkOrderAccess(order, ctx);
    if (denied) return error("FORBIDDEN", denied, 403);

    return success(order);
  } catch (e) {
    return error("INTERNAL_ERROR", "获取订单详情失败", 500);
  }
}

async function handlePut(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;

    // 先查询订单，检查行级权限
    const existing = await getOrderById(id, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    if (!existing) return notFound("订单不存在");

    const denied = checkOrderAccess(existing, ctx);
    if (denied) return error("FORBIDDEN", denied, 403);

    const body = await request.json();

    // 特殊操作：取消订单
    if (body._action === "cancel") {
      const parsed = cancelOrderSchema.safeParse(body);
      if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
      // 后端兜底：operational_void 仅 super_admin/campus_admin 可用
      if (!isReasonAllowedForRoles(parsed.data.reasonCode, ctx.roles)) {
        return error("FORBIDDEN", "当前角色无权使用该取消原因", 403);
      }
      const result = await cancelOrder(id, {
        reasonCode: parsed.data.reasonCode,
        reason: parsed.data.reason,
      }, {
        operatorId: ctx.userId,
        orgScope: { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll },
      });
      // 事务后 best-effort 关闭三方支付通道（API route 层调用，避免 cron 链路把 wechat-pay/alipay 拉进 Edge candidate）
      if (result.thirdPartyPaymentsToClose?.length) {
        await closePaymentChannels(result.thirdPartyPaymentsToClose);
      }
      return success(result);
    }

    // 特殊操作：审批拒绝后重新提交
    if (body._action === "resubmit") {
      const parsed = resubmitOrderSchema.safeParse(body);
      if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
      const result = await resubmitOrder(id, parsed.data, {
        orgIds: ctx.orgIds,
        orgScopeAll: ctx.orgScopeAll,
      });
      return success(result);
    }

    const parsed = updateOrderSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const order = await updateOrder(id, parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(order);
  } catch (e) {
    const message = e instanceof Error ? e.message : "更新订单失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

async function handleDelete(_request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;

    // 先查询订单，检查行级权限
    const existing = await getOrderById(id, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    if (!existing) return notFound("订单不存在");

    const denied = checkOrderAccess(existing, ctx);
    if (denied) return error("FORBIDDEN", denied, 403);

    await deleteOrder(id, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success({ deleted: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : "删除订单失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "orders:read" });
export const PUT = withAuth(handlePut, { permission: "orders:write" });
export const DELETE = withAuth(handleDelete, { permission: "orders:write" });
