/**
 * GET /api/wechat/mini/schoolin/schools
 * 小程序校英 — 列出学校（仅销售可访问）
 */

import { NextRequest } from "next/server";
import { withMiniAuth, assertSchoolInSalesRole, type MiniAuthContext } from "@/lib/mini-auth";
import { paginated, serverError } from "@/lib/api-response";
import { getMiniOrgScope } from "@/lib/mini-org-scope";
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
      // M2.5 批 5：现场派生 mini org scope（双源 union），SchoolIn 收敛为 org 内可见
      orgScope: await getMiniOrgScope(ctx),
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
