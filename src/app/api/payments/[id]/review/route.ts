import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { reviewOfflinePayment } from "@/services/finance.service";
import { reviewPaymentSchema } from "@/schemas/finance";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/payments/[id]/review — 财务审核线下支付 */
async function handlePost(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    const input = reviewPaymentSchema.parse(body);
    const result = await reviewOfflinePayment(id, input, ctx.userId, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(result);
  } catch (e) {
    if (e instanceof Error && e.name === "ZodError") {
      return error("VALIDATION_ERROR", "参数验证失败", 400);
    }
    const message = e instanceof Error ? e.message : "审核失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "finance:write" });
