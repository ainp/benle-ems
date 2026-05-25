import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { createAdjustSchema } from "@/schemas/class-hour";
import { createAdjust, queryPendingAdjusts } from "@/services/class-hour.service";
import { success, error } from "@/lib/api-response";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";

/** GET /api/class-hour-adjusts — 查询待审核调整 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    // 多校区适配
    let campusId: string | undefined;
    try {
      campusId = resolveCampusFilter(ctx, request.nextUrl.searchParams.get("campusId"));
    } catch (e) {
      if (e instanceof CampusForbiddenError) return error("FORBIDDEN", e.message, 403);
      throw e;
    }

    const data = await queryPendingAdjusts({ orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll }, campusId);
    return success(data);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** POST /api/class-hour-adjusts — 创建课时调整申请 */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createAdjustSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const result = await createAdjust(parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建调整失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "class-hours:read" });
export const POST = withAuth(handlePost, { permission: "class-hours:write" });
