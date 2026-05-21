import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, serverError, forbidden, error } from "@/lib/api-response";
import { markDispute, FranchiseSettlementError } from "@/services/franchise-settlement.service";
import { markDisputeSchema } from "@/schemas/franchise-settlement";
import { buildSettlementScope, assertCanAccessSettlements } from "@/lib/franchise-settlement-scope";

/** POST /api/franchise-settlements/[id]/dispute — 标记争议 {1,2,3}→4 */
async function handlePost(req: NextRequest, ctx: AuthContext, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    assertCanAccessSettlements(ctx);
    const body = await req.json().catch(() => ({}));
    const parsed = markDisputeSchema.safeParse({ id, ...(body ?? {}) });
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      const code = first?.code === "unrecognized_keys" ? "FORBIDDEN_FIELD" : "VALIDATION_ERROR";
      return error(code, first?.message ?? "参数不合法");
    }
    const row = await markDispute(parsed.data, buildSettlementScope(ctx));
    return success(row);
  } catch (e) {
    if (e instanceof FranchiseSettlementError) {
      if (e.code === "FORBIDDEN") return forbidden(e.message);
      if (e.code === "NOT_FOUND") return error(e.code, e.message, 404);
      if (e.code === "INVALID_STATE") return error(e.code, e.message, 409);
      return error(e.code, e.message, 400);
    }
    return serverError(e, "标记争议失败");
  }
}

export const POST = withAuth(handlePost);
