import { NextRequest } from "next/server";
import { createLeadSchema, leadQuerySchema } from "@/schemas/lead";
import { createLead, queryLeads } from "@/services/lead.service";
import { success, paginated, error, forbidden } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { getDataScope } from "@/lib/data-scope";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";
import { assertCampusOrgAccess } from "@/lib/org-scope";

/** GET /api/leads — 查询线索列表 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const searchParams = request.nextUrl.searchParams;

    // sales 角色强制过滤为自己名下的线索
    const scope = getDataScope(ctx);
    const salesUserId = scope === "sales"
      ? ctx.userId
      : searchParams.get("salesUserId") || undefined;

    const campusId = resolveCampusFilter(ctx, searchParams.get("campusId"));

    const parsed = leadQuerySchema.safeParse({
      campusId,
      page: searchParams.get("page"),
      pageSize: searchParams.get("pageSize"),
      keyword: searchParams.get("keyword") || undefined,
      followUpProgress: searchParams.get("followUpProgress") || undefined,
      salesUserId,
      channel: searchParams.get("channel") || undefined,
    });

    if (!parsed.success) {
      return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    }

    const result = await queryLeads(parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    if (e instanceof CampusForbiddenError) return forbidden(e.message);
    const message = e instanceof Error ? e.message : "查询线索失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** POST /api/leads — 创建线索 */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    // sales 角色创建线索时，自动设为自己名下
    const scope = getDataScope(ctx);
    if (scope === "sales" && !body.salesUserId) {
      body.salesUserId = ctx.userId;
    }
    const parsed = createLeadSchema.safeParse(body);

    if (!parsed.success) {
      return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    }

    // P0 写入防御：校验 input.campusId 在 ctx 可见 org 范围（防 Extension 派生跨 org 注入）
    try {
      await assertCampusOrgAccess({ orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll }, parsed.data.campusId);
    } catch (e) {
      return forbidden(e instanceof Error ? e.message : "无权操作该校区");
    }

    const lead = await createLead(parsed.data, ctx.userId);
    return success(lead);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建线索失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "marketing:read" });
export const POST = withAuth(handlePost, { permission: "marketing:write" });
