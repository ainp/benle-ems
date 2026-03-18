import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { createAdjustSchema } from "@/schemas/class-hour";
import { createAdjust, queryPendingAdjusts } from "@/services/class-hour.service";
import { success, error } from "@/lib/api-response";
import { getDataScope } from "@/lib/data-scope";

/** GET /api/class-hour-adjusts — 查询待审核调整 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    // 校区级角色强制 campusId 过滤
    const scope = getDataScope(ctx);
    const campusId = scope === "campus"
      ? ctx.campusIds[0]
      : (request.nextUrl.searchParams.get("campusId") || undefined);

    const data = await queryPendingAdjusts(campusId);
    return success(data);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** POST /api/class-hour-adjusts — 创建课时调整申请 */
async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createAdjustSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const result = await createAdjust(parsed.data);
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建调整失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "class-hours:read" });
export const POST = withAuth(handlePost, { permission: "class-hours:write" });
