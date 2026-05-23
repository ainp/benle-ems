import { NextRequest } from "next/server";
import { createVisitSchema } from "@/schemas/visit";
import { createVisit, queryVisits } from "@/services/visit.service";
import { success, paginated, error, forbidden } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { getDataScope } from "@/lib/data-scope";
import { assertCampusOrgAccess } from "@/lib/org-scope";

/** GET /api/visits — 查询到访记录 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const campusId = sp.get("campusId");
    if (!campusId) return error("VALIDATION_ERROR", "请选择校区");

    // sales 角色强制过滤为自己创建的到访记录
    const scope = getDataScope(ctx);
    const createdById = scope === "sales" ? ctx.userId : undefined;

    const result = await queryVisits({
      campusId,
      studentId: sp.get("studentId") || undefined,
      leadId: sp.get("leadId") || undefined,
      createdById,
      page: Math.max(1, Number(sp.get("page")) || 1),
      pageSize: Math.min(100, Math.max(1, Number(sp.get("pageSize")) || 20)),
    }, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });

    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询到访记录失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** POST /api/visits — 创建到访记录 */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createVisitSchema.safeParse(body);

    if (!parsed.success) {
      return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    }

    // P0 写入防御：校验 input.campusId 在 ctx 可见 org 范围
    try {
      await assertCampusOrgAccess({ orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll }, parsed.data.campusId);
    } catch (e) {
      return forbidden(e instanceof Error ? e.message : "无权操作该校区");
    }

    const record = await createVisit(parsed.data);
    return success(record);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建到访记录失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "marketing:read" });
export const POST = withAuth(handlePost, { permission: "marketing:write" });
