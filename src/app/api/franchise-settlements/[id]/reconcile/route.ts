import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, serverError, forbidden, error } from "@/lib/api-response";
import { reconcileSettlement, FranchiseSettlementError } from "@/services/franchise-settlement.service";
import { buildSettlementScope, assertCanAccessSettlements } from "@/lib/franchise-settlement-scope";

/** POST /api/franchise-settlements/[id]/reconcile — 已核销 3→5（仅 HQ） */
async function handlePost(_req: NextRequest, ctx: AuthContext, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    assertCanAccessSettlements(ctx);
    const row = await reconcileSettlement(id, buildSettlementScope(ctx));
    return success(row);
  } catch (e) {
    if (e instanceof FranchiseSettlementError) {
      if (e.code === "FORBIDDEN") return forbidden(e.message);
      if (e.code === "NOT_FOUND") return error(e.code, e.message, 404);
      if (e.code === "INVALID_STATE") return error(e.code, e.message, 409);
      return error(e.code, e.message, 400);
    }
    return serverError(e, "核销失败");
  }
}

export const POST = withAuth(handlePost);
