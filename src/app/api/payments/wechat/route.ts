import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { createWechatPayment, createWechatDepositPayment } from "@/services/finance-payment.service";
import { success, error } from "@/lib/api-response";
import { z } from "zod";

// 支持订单或定金二选一；payeeAccountId 为 P2-A 人工指定收款账户（可选）
const wechatPaySchema = z.object({
  orderId: z.string().min(1).optional(),
  depositId: z.string().min(1).optional(),
  payeeAccountId: z.string().min(1).optional(),
}).refine(
  (d) => (d.orderId && !d.depositId) || (!d.orderId && d.depositId),
  { message: "请提供 orderId 或 depositId（二选一）" }
);

/** POST /api/payments/wechat — 创建微信支付订单，返回 codeUrl */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    const { orderId, depositId, payeeAccountId } = wechatPaySchema.parse(body);

    const orgScope = { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll };
    const result = depositId
      ? await createWechatDepositPayment(depositId, orgScope, { payeeAccountId })
      : await createWechatPayment(orderId!, orgScope, { payeeAccountId });

    return success(result);
  } catch (e) {
    if (e instanceof Error && e.name === "ZodError") {
      return error("VALIDATION_ERROR", "参数验证失败", 400);
    }
    const message = e instanceof Error ? e.message : "创建支付失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "orders:write" });
