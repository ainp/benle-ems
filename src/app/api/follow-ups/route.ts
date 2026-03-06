import { NextRequest } from "next/server";
import { createFollowUpSchema } from "@/schemas/follow-up";
import { createFollowUp, queryFollowUps } from "@/services/follow-up.service";
import { success, paginated, error } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { getDataScope } from "@/lib/data-scope";

/** GET /api/follow-ups — 查询沟通记录 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const campusId = sp.get("campusId");
    if (!campusId) return error("VALIDATION_ERROR", "请选择校区");

    // sales 角色强制过滤为自己创建的沟通记录
    const scope = getDataScope(ctx);
    const createdById = scope === "sales" ? ctx.userId : undefined;

    const result = await queryFollowUps({
      campusId,
      studentId: sp.get("studentId") || undefined,
      leadId: sp.get("leadId") || undefined,
      createdById,
      page: Math.max(1, Number(sp.get("page")) || 1),
      pageSize: Math.min(100, Math.max(1, Number(sp.get("pageSize")) || 20)),
    });

    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询沟通记录失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** POST /api/follow-ups — 创建沟通记录 */
async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createFollowUpSchema.safeParse(body);

    if (!parsed.success) {
      return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    }

    const record = await createFollowUp(parsed.data);
    return success(record);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建沟通记录失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "marketing:read" });
export const POST = withAuth(handlePost, { permission: "marketing:write" });
