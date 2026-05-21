/**
 * GET /api/wechat/mini/schoolin/schools
 * 小程序校英 — 列出学校（仅销售可访问）
 */

import { NextRequest } from "next/server";
import { withMiniAuth, assertSchoolInSalesRole, type MiniAuthContext } from "@/lib/mini-auth";
import { paginated, serverError } from "@/lib/api-response";
import { listSchools } from "@/services/schoolin.service";
import { recordAudit } from "@/services/schoolin-audit.service";

async function handleGet(request: NextRequest, ctx: MiniAuthContext) {
  try {
    const denied = assertSchoolInSalesRole(ctx);
    if (denied) return denied;

    const sp = request.nextUrl.searchParams;
    const page = Math.max(1, parseInt(sp.get("page") || "1", 10));
    const pageSize = Math.min(50, Math.max(1, parseInt(sp.get("pageSize") || "20", 10)));

    const result = await listSchools({
      userCampusIds: ctx.campusIds,
      city: sp.get("city") || undefined,
      district: sp.get("district") || undefined,
      level: sp.get("level") || undefined,
      keyword: sp.get("keyword") || undefined,
      page,
      pageSize,
      // M2.2-ii: 单租户期 orgScopeAll=true 与 orgIds=[HQ] 完全等价
      // TODO(M3): mini token payload 加 orgIds，对齐 PC 端 ctx.orgIds/orgScopeAll
      orgScope: { orgIds: [], orgScopeAll: true },
    });

    void recordAudit({
      userId: ctx.userId,
      action: "view_schools",
      resultCount: result.data.length,
      request,
      source: "mini",
    });

    return paginated(result.data, result.total, page, pageSize);
  } catch (e) {
    return serverError(e, "查询学校失败");
  }
}

export const GET = withMiniAuth(handleGet);
