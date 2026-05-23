import { NextRequest } from "next/server";
import { createFollowUpSchema } from "@/schemas/follow-up";
import { createFollowUp, queryFollowUps } from "@/services/follow-up.service";
import { success, paginated, error, forbidden } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { getDataScope } from "@/lib/data-scope";
import { assertSalesOwnsLead } from "@/lib/lead-access";
import { assertCampusOrgAccess } from "@/lib/org-scope";

/** GET /api/follow-ups — 查询沟通记录
 *
 * P1-5 sales 过滤语义：从「我创建的跟进」改为「我名下 lead 上的所有跟进」，
 * 让销售能看到管理员/前台帮忙打的电话记录，避免误以为客户没人理而重复打扰。
 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const campusId = sp.get("campusId");
    if (!campusId) return error("VALIDATION_ERROR", "请选择校区");

    const scope = getDataScope(ctx);
    const salesUserIdFilter = scope === "sales" ? ctx.userId : undefined;

    const result = await queryFollowUps({
      campusId,
      studentId: sp.get("studentId") || undefined,
      leadId: sp.get("leadId") || undefined,
      salesUserIdFilter,
      page: Math.max(1, Number(sp.get("page")) || 1),
      pageSize: Math.min(100, Math.max(1, Number(sp.get("pageSize")) || 20)),
    }, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });

    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询沟通记录失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** POST /api/follow-ups — 创建沟通记录
 *
 * P0-1 行级守卫：sales 只能给自己名下 lead 写跟进，
 * 否则可污染他人 lead 的 firstTouchedAt / lastFollowUpAt / intention / progress（直接影响看板 KPI）。
 */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createFollowUpSchema.safeParse(body);

    if (!parsed.success) {
      return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    }

    // P0 写入防御：校验 input.campusId 在 ctx 可见 org 范围
    try {
      await assertCampusOrgAccess({ orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll }, parsed.data.campusId);
    } catch (e) {
      return forbidden(e instanceof Error ? e.message : "无权操作该校区");
    }

    if (parsed.data.leadId) {
      const denied = await assertSalesOwnsLead(ctx, parsed.data.leadId);
      if (denied) return denied;
    }

    const record = await createFollowUp(parsed.data, ctx.userId);
    return success(record);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建沟通记录失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "marketing:read" });
export const POST = withAuth(handlePost, { permission: "marketing:write" });
