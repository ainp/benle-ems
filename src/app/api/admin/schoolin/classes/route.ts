/**
 * GET /api/admin/schoolin/classes?schoolDictId=xxx
 * 校英 SchoolIn — 列出某学校所有班级（含「未识别班级」桶）
 */

import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error, serverError } from "@/lib/api-response";
import { listClassesBySchool } from "@/services/schoolin.service";
import { recordAudit } from "@/services/schoolin-audit.service";

async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const schoolDictId = request.nextUrl.searchParams.get("schoolDictId");
    if (!schoolDictId) return error("VALIDATION_ERROR", "缺少 schoolDictId 参数", 400);

    const result = await listClassesBySchool({
      schoolDictId,
      orgScope: { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll },
    });

    void recordAudit({
      userId: ctx.userId,
      action: "view_classes",
      targetSchoolDictId: schoolDictId,
      resultCount: result.data.length,
      request,
    });

    return success(result.data);
  } catch (e) {
    return serverError(e, "查询班级失败");
  }
}

export const GET = withAuth(handleGet, { permission: "schoolin:read" });
