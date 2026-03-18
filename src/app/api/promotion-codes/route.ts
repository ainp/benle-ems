import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { codeQuerySchema } from "@/schemas/promotion";
import { queryCodes } from "@/services/promotion.service";
import { paginated, error } from "@/lib/api-response";

async function handleGet(request: NextRequest, _ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const parsed = codeQuerySchema.safeParse({
      batchId: sp.get("batchId") || undefined,
      status: sp.get("status") || undefined,
      campusId: sp.get("campusId") || undefined,
      managerId: sp.get("managerId") || undefined,
      page: sp.get("page"),
      pageSize: sp.get("pageSize"),
    });
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const result = await queryCodes(parsed.data);
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "promotions:read" });
