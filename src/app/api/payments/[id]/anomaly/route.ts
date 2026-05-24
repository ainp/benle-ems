import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { markReconcileAnomaly } from "@/services/finance.service";
import { success, error } from "@/lib/api-response";
import { z } from "zod";

type RouteParams = { params: Promise<{ id: string }> };

const anomalySchema = z.object({
  reviewComment: z.string().min(2, "请填写异常说明（至少 2 字）").max(500),
});

/** POST /api/payments/[id]/anomaly — 标记微信/支付宝对账异常（不回退订单状态） */
async function handlePost(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    const { reviewComment } = anomalySchema.parse(body);
    const result = await markReconcileAnomaly(id, ctx.userId, reviewComment, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(result);
  } catch (e) {
    if (e instanceof Error && e.name === "ZodError") {
      return error("VALIDATION_ERROR", "参数验证失败", 400);
    }
    const message = e instanceof Error ? e.message : "标记异常失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "finance:write" });
