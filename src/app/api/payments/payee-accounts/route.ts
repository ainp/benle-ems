import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { listPayeeAccountCandidates } from "@/services/finance-payment.service";
import { success, error } from "@/lib/api-response";

/**
 * GET /api/payments/payee-accounts?campusId=&channel=wechat|alipay
 * P2-A 下单时人工指定收款账户的候选列表（真实独立账户池，池 < 2 返回空 → 前端不展示选择器）。
 * 权限对齐下单（orders:write）；RLS 保证加盟商只见本 org 账户。
 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const { searchParams } = new URL(request.url);
    const campusId = searchParams.get("campusId");
    const channel = searchParams.get("channel");
    if (!campusId) return error("VALIDATION_ERROR", "缺少 campusId", 400);
    if (channel !== "wechat" && channel !== "alipay") {
      return error("VALIDATION_ERROR", "channel 仅支持 wechat | alipay", 400);
    }

    const orgScope = { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll };
    const candidates = await listPayeeAccountCandidates(campusId, channel, orgScope);
    return success(candidates);
  } catch (e) {
    const message = e instanceof Error ? e.message : "获取收款账户候选失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "orders:write" });
