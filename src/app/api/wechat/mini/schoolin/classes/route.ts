/**
 * GET /api/wechat/mini/schoolin/classes?schoolDictId=xxx
 */

import { NextRequest } from "next/server";
import { withMiniAuth, assertSchoolInSalesRole, type MiniAuthContext } from "@/lib/mini-auth";
import { success, error, serverError } from "@/lib/api-response";
import { getMiniOrgScope } from "@/lib/mini-org-scope";
import { listClassesBySchool } from "@/services/schoolin.service";
import { recordAudit } from "@/services/schoolin-audit.service";

async function handleGet(request: NextRequest, ctx: MiniAuthContext) {
  try {
    const denied = assertSchoolInSalesRole(ctx);
    if (denied) return denied;
    const schoolDictId = request.nextUrl.searchParams.get("schoolDictId");
    if (!schoolDictId) return error("VALIDATION_ERROR", "缺少 schoolDictId 参数", 400);

    const result = await listClassesBySchool({
      schoolDictId,
      // M2.5 批 5：现场派生 mini org scope（双源 union），SchoolIn 收敛为 org 内可见
      orgScope: await getMiniOrgScope(ctx),
    });

    void recordAudit({
      userId: ctx.userId,
      action: "view_classes",
      targetSchoolDictId: schoolDictId,
      resultCount: result.data.length,
      request,
      source: "mini",
    });

    return success(result.data);
  } catch (e) {
    return serverError(e, "查询班级失败");
  }
}

export const GET = withMiniAuth(handleGet);
