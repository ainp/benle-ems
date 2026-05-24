import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { createOfflinePayment } from "@/services/finance.service";
import { offlinePaymentSchema } from "@/schemas/finance";
import { success, error } from "@/lib/api-response";

/** POST /api/payments/offline — 提交线下支付凭证 */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    const input = offlinePaymentSchema.parse(body);
    const result = await createOfflinePayment(input, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(result);
  } catch (e) {
    if (e instanceof Error && e.name === "ZodError") {
      return error("VALIDATION_ERROR", "参数验证失败", 400);
    }
    const message = e instanceof Error ? e.message : "提交失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "orders:write" });
