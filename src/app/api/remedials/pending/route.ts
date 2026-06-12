import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { pendingRemedialQuerySchema } from "@/schemas/class";
import { listPendingAttendances, countPendingAttendances } from "@/services/remedial.service";
import { success, paginated, error } from "@/lib/api-response";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";

/**
 * GET /api/remedials/pending
 *   常规：返回待安排补课列表（请假/缺课 且未安排活跃补课）
 *   countOnly=1：只返回总数（用于侧边栏徽标轮询）
 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const parsed = pendingRemedialQuerySchema.safeParse({
      page: sp.get("page") || "1",
      pageSize: sp.get("pageSize") || "20",
      campusId: sp.get("campusId") || undefined,
      classId: sp.get("classId") || undefined,
      keyword: sp.get("keyword") || undefined,
      recentDays: sp.get("recentDays") || undefined,
      countOnly: sp.get("countOnly") || undefined,
    });
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    // 多校区适配
    let campusId: string | undefined;
    try {
      campusId = resolveCampusFilter(ctx, parsed.data.campusId);
    } catch (e) {
      if (e instanceof CampusForbiddenError) return error("FORBIDDEN", e.message, 403);
      throw e;
    }

    const orgScope = { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll };
    if (parsed.data.countOnly) {
      const count = await countPendingAttendances(orgScope, campusId, parsed.data.recentDays);
      return success({ count });
    }

    const result = await listPendingAttendances({ ...parsed.data, campusId }, orgScope);
    return paginated(result.data, result.total, parsed.data.page, parsed.data.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "classes:read" });
