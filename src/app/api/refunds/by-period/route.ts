import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { periodRefundRequestSchema } from "@/schemas/finance";
import { createPeriodRefundRequest, previewPeriodRefund } from "@/services/finance-refund.service";
import { canAccessCampus } from "@/lib/campus-scope";
import { prisma } from "@/lib/prisma";
import { success, error, notFound } from "@/lib/api-response";

/** 通过 orderItemId 反查 order.campusId 做行级校验 */
async function checkOrderItemAccess(orderItemId: string, ctx: AuthContext) {
  const item = await prisma.orderItem.findUnique({
    where: { id: orderItemId },
    select: { order: { select: { campusId: true } } },
  });
  if (!item) return { error: notFound("订单项不存在") } as const;
  if (!canAccessCampus(ctx, item.order.campusId)) {
    return { error: error("FORBIDDEN", "无权访问其他校区的订单", 403) } as const;
  }
  return { error: null } as const;
}

/** GET /api/refunds/by-period?orderItemId=X&seqNos=1,2 — 预览（不落库） */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const orderItemId = sp.get("orderItemId");
    const seqNos = (sp.get("seqNos") ?? "").split(",").map((s) => parseInt(s, 10)).filter((n) => !Number.isNaN(n));
    if (!orderItemId || seqNos.length === 0) return error("VALIDATION_ERROR", "缺少参数");

    const access = await checkOrderItemAccess(orderItemId, ctx);
    if (access.error) return access.error;

    const data = await previewPeriodRefund({ orderItemId, seqNos }, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(data);
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "预览失败", 500);
  }
}

/** POST /api/refunds/by-period — 创建按期退费申请 */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = periodRefundRequestSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const access = await checkOrderItemAccess(parsed.data.orderItemId, ctx);
    if (access.error) return access.error;

    const refund = await createPeriodRefundRequest(parsed.data, {
      userId: ctx.userId,
      isSuperAdmin: ctx.isSuperAdmin,
      roles: ctx.roles,
      orgScope: { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll },
    });
    return success(refund);
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "创建退费申请失败", 500);
  }
}

// 按期退费与整单退费权限一致：销售在订单详情发起，财务审批
export const GET = withAuth(handleGet, { permission: "orders:read" });
export const POST = withAuth(handlePost, { permission: "orders:write" });
