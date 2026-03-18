import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { reconciliationQuerySchema } from "@/schemas/finance";
import { queryReconciliations } from "@/services/finance.service";
import { paginated, error } from "@/lib/api-response";

async function handleGet(request: NextRequest, _ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const parsed = reconciliationQuerySchema.safeParse({
      channel: sp.get("channel") || undefined,
      startDate: sp.get("startDate") || undefined,
      endDate: sp.get("endDate") || undefined,
      page: sp.get("page"),
      pageSize: sp.get("pageSize"),
    });
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const result = await queryReconciliations(parsed.data);
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询对账失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "finance:read" });
