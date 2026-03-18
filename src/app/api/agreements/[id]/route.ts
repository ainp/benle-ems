import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { signAgreement } from "@/services/promotion.service";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/** PUT /api/agreements/[id] — 签署合同 */
async function handlePut(request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    if (!body.signatureUrl) return error("VALIDATION_ERROR", "请提供签名 URL");
    const result = await signAgreement(id, body.signatureUrl);
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "签署失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const PUT = withAuth(handlePut, { permission: "orders:write" });
