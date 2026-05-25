import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { createCombinationSchema, combinationQuerySchema } from "@/schemas/promotion";
import { queryCombinations, createCombination } from "@/services/promotion.service";
import { success, paginated, error } from "@/lib/api-response";

async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const parsed = combinationQuerySchema.safeParse({
      campusId: sp.get("campusId") || undefined,
      status: sp.get("status") || undefined,
      page: sp.get("page"),
      pageSize: sp.get("pageSize"),
    });
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const result = await queryCombinations(parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createCombinationSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const combo = await createCombination(parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(combo);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "promotions:read" });
export const POST = withAuth(handlePost, { permission: "promotions:write" });
