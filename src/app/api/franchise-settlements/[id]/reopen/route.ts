import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, serverError, forbidden, error } from "@/lib/api-response";
import { reopenFromDispute, FranchiseSettlementError } from "@/services/franchise-settlement.service";
import { buildSettlementScope, assertCanAccessSettlements } from "@/lib/franchise-settlement-scope";

/** POST /api/franchise-settlements/[id]/reopen — 争议→重发待确认 4→1（仅 HQ） */
async function handlePost(_req: NextRequest, ctx: AuthContext, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    assertCanAccessSettlements(ctx);
    const row = await reopenFromDispute(id, buildSettlementScope(ctx));
    return success(row);
  } catch (e) {
    if (e instanceof FranchiseSettlementError) {
      if (e.code === "FORBIDDEN") return forbidden(e.message);
      if (e.code === "NOT_FOUND") return error(e.code, e.message, 404);
      if (e.code === "INVALID_STATE") return error(e.code, e.message, 409);
      return error(e.code, e.message, 400);
    }
    return serverError(e, "重置失败");
  }
}

export const POST = withAuth(handlePost);
