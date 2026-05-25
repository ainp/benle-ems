/**
 * GET /api/admin/schoolin/classmates?schoolDictId=&grade=&classNo=&page=&pageSize=
 * 校英 SchoolIn — 列出某班同学 + 同校其他班学生（两段返回）
 *
 * grade / classNo 传 "null" 字符串表示参照「未识别班级」桶（此时 otherClasses 段为空）
 */

import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error, serverError } from "@/lib/api-response";
import { listClassmates } from "@/services/schoolin.service";
import { recordAudit } from "@/services/schoolin-audit.service";
import { parseIntOrNull } from "@/lib/parse-int-or-null";

async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const schoolDictId = sp.get("schoolDictId");
    if (!schoolDictId) return error("VALIDATION_ERROR", "缺少 schoolDictId 参数", 400);

    const grade = parseIntOrNull(sp.get("grade"));
    const classNo = parseIntOrNull(sp.get("classNo"));
    const page = Math.max(1, parseInt(sp.get("page") || "1", 10));
    const pageSize = Math.min(100, Math.max(1, parseInt(sp.get("pageSize") || "30", 10)));

    // M2.5 批 5：修 P0 — classmates 此前对全 org 敞开，补传 ctx org scope
    const result = await listClassmates({
      schoolDictId,
      grade,
      classNo,
      page,
      pageSize,
      orgScope: { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll },
    });

    void recordAudit({
      userId: ctx.userId,
      action: "view_classmates",
      targetSchoolDictId: schoolDictId,
      grade,
      classNo,
      resultCount: result.sameClassTotal + result.otherClassesTotal,
      request,
    });

    return success(result);
  } catch (e) {
    return serverError(e, "查询校友失败");
  }
}

export const GET = withAuth(handleGet, { permission: "schoolin:read" });
