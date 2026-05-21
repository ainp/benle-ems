import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, serverError, forbidden, error } from "@/lib/api-response";
import { getSettlement, FranchiseSettlementError } from "@/services/franchise-settlement.service";
import { buildSettlementScope, assertCanAccessSettlements } from "@/lib/franchise-settlement-scope";

/** GET /api/franchise-settlements/[id] — 详情 */
async function handleGet(_req: NextRequest, ctx: AuthContext, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    assertCanAccessSettlements(ctx);
    const row = await getSettlement(id, buildSettlementScope(ctx));
    return success(row);
  } catch (e) {
    if (e instanceof FranchiseSettlementError) {
      if (e.code === "FORBIDDEN") return forbidden(e.message);
      if (e.code === "NOT_FOUND") return error(e.code, e.message, 404);
      return error(e.code, e.message, 400);
    }
    return serverError(e, "查询月结失败");
  }
}

export const GET = withAuth(handleGet);
