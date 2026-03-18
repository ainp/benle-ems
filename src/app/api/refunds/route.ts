import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { createRefundSchema, refundQuerySchema } from "@/schemas/finance";
import { createRefund, queryRefunds } from "@/services/finance.service";
import { success, paginated, error } from "@/lib/api-response";
import { getDataScope } from "@/lib/data-scope";

async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;

    // 校区级角色强制 campusId 过滤
    const scope = getDataScope(ctx);
    const campusId = scope === "campus"
      ? ctx.campusIds[0]
      : (sp.get("campusId") || undefined);

    const parsed = refundQuerySchema.safeParse({
      paymentId: sp.get("paymentId") || undefined,
      status: sp.get("status") || undefined,
      campusId,
      page: sp.get("page"),
      pageSize: sp.get("pageSize"),
    });
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const result = await queryRefunds(parsed.data);
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询退款失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createRefundSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const refund = await createRefund(parsed.data);
    return success(refund);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建退款失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "finance:read" });
export const POST = withAuth(handlePost, { permission: "finance:write" });
