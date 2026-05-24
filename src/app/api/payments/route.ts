import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { paymentQuerySchema } from "@/schemas/finance";
import { queryPayments, createPaymentForOrder } from "@/services/finance.service";
import { success, paginated, error } from "@/lib/api-response";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";

async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;

    // 多校区适配：前端传 campusId 且在 ctx.campusIds 里 → 用前端选的；越权 → 403
    let campusId: string | undefined;
    try {
      campusId = resolveCampusFilter(ctx, sp.get("campusId"));
    } catch (e) {
      if (e instanceof CampusForbiddenError) return error("FORBIDDEN", e.message, 403);
      throw e;
    }

    const parsed = paymentQuerySchema.safeParse({
      orderId: sp.get("orderId") || undefined,
      bizType: sp.get("bizType") || undefined,
      status: sp.get("status") || undefined,
      payMethod: sp.get("payMethod") || undefined,
      subChannel: sp.get("subChannel") || undefined,
      reviewStatus: sp.get("reviewStatus") || undefined,
      startDate: sp.get("startDate") || undefined,
      endDate: sp.get("endDate") || undefined,
      campusId,
      page: sp.get("page"),
      pageSize: sp.get("pageSize"),
    });
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const result = await queryPayments(parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询支付失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** POST /api/payments — 为订单创建支付单 */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    if (!body.orderId) return error("VALIDATION_ERROR", "请指定订单 ID");
    const payment = await createPaymentForOrder(body.orderId, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(payment);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建支付失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "finance:read" });
export const POST = withAuth(handlePost, { permission: "finance:write" });
