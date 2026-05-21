/**
 * GET /api/admin/schoolin/schools
 * 校英 SchoolIn — 列出学校（按销售自己校区优先排序）
 *
 * 权限：schoolin:read（sales / super_admin / campus_admin）
 * Query: city / district / level / keyword / page / pageSize
 */

import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { paginated, serverError } from "@/lib/api-response";
import { listSchools } from "@/services/schoolin.service";
import { recordAudit } from "@/services/schoolin-audit.service";

async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const page = Math.max(1, parseInt(sp.get("page") || "1", 10));
    const pageSize = Math.min(100, Math.max(1, parseInt(sp.get("pageSize") || "20", 10)));

    const result = await listSchools({
      userCampusIds: ctx.campusIds,
      city: sp.get("city") || undefined,
      district: sp.get("district") || undefined,
      level: sp.get("level") || undefined,
      keyword: sp.get("keyword") || undefined,
      page,
      pageSize,
      orgScope: { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll },
    });

    void recordAudit({
      userId: ctx.userId,
      action: "view_schools",
      resultCount: result.data.length,
      request,
    });

    return paginated(result.data, result.total, page, pageSize);
  } catch (e) {
    return serverError(e, "查询学校失败");
  }
}

export const GET = withAuth(handleGet, { permission: "schoolin:read" });
