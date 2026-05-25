/**
 * GET /api/wechat/mini/schoolin/classmates
 */

import { NextRequest } from "next/server";
import { withMiniAuth, assertSchoolInSalesRole, type MiniAuthContext } from "@/lib/mini-auth";
import { success, error, serverError } from "@/lib/api-response";
import { getMiniOrgScope } from "@/lib/mini-org-scope";
import { listClassmates } from "@/services/schoolin.service";
import { recordAudit } from "@/services/schoolin-audit.service";
import { parseIntOrNull } from "@/lib/parse-int-or-null";

async function handleGet(request: NextRequest, ctx: MiniAuthContext) {
  try {
    const denied = assertSchoolInSalesRole(ctx);
    if (denied) return denied;

    const sp = request.nextUrl.searchParams;
    const schoolDictId = sp.get("schoolDictId");
    if (!schoolDictId) return error("VALIDATION_ERROR", "缺少 schoolDictId 参数", 400);

    const grade = parseIntOrNull(sp.get("grade"));
    const classNo = parseIntOrNull(sp.get("classNo"));
    const page = Math.max(1, parseInt(sp.get("page") || "1", 10));
    const pageSize = Math.min(50, Math.max(1, parseInt(sp.get("pageSize") || "30", 10)));

    // M2.5 批 5：现场派生 mini org scope，修 P0 — classmates 此前对全 org 敞开
    const result = await listClassmates({
      schoolDictId,
      grade,
      classNo,
      page,
      pageSize,
      orgScope: await getMiniOrgScope(ctx),
    });

    void recordAudit({
      userId: ctx.userId,
      action: "view_classmates",
      targetSchoolDictId: schoolDictId,
      grade,
      classNo,
      resultCount: result.sameClassTotal + result.otherClassesTotal,
      request,
      source: "mini",
    });

    return success(result);
  } catch (e) {
    return serverError(e, "查询校友失败");
  }
}

export const GET = withMiniAuth(handleGet);
