import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { periodRefundRequestSchema } from "@/schemas/finance";
import { createPeriodRefundRequest, previewPeriodRefund } from "@/services/finance-refund.service";
import { success, error } from "@/lib/api-response";

/** GET /api/refunds/by-period?orderItemId=X&seqNos=1,2 — 预览（不落库） */
async function handleGet(request: NextRequest, _ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const orderItemId = sp.get("orderItemId");
    const seqNos = (sp.get("seqNos") ?? "").split(",").map((s) => parseInt(s, 10)).filter((n) => !Number.isNaN(n));
    if (!orderItemId || seqNos.length === 0) return error("VALIDATION_ERROR", "缺少参数");
    const data = await previewPeriodRefund({ orderItemId, seqNos });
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
    const refund = await createPeriodRefundRequest(parsed.data, ctx.userId);
    return success(refund);
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "创建退费申请失败", 500);
  }
}

export const GET = withAuth(handleGet, { permission: "finance:read" });
export const POST = withAuth(handlePost, { permission: "finance:write" });
