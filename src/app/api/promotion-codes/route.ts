import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { codeQuerySchema } from "@/schemas/promotion";
import { queryCodes } from "@/services/promotion.service";
import { paginated, error, forbidden } from "@/lib/api-response";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";

async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const campusId = resolveCampusFilter(ctx, sp.get("campusId"));
    const parsed = codeQuerySchema.safeParse({
      batchId: sp.get("batchId") || undefined,
      status: sp.get("status") || undefined,
      campusId,
      managerId: sp.get("managerId") || undefined,
      page: sp.get("page"),
      pageSize: sp.get("pageSize"),
    });
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const result = await queryCodes(parsed.data);
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    if (e instanceof CampusForbiddenError) return forbidden(e.message);
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "promotions:read" });
