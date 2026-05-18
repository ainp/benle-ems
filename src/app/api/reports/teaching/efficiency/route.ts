import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";
import { getDataScope } from "@/lib/data-scope";
import { parseRange } from "@/lib/date-range";
import { getTeacherEfficiency } from "@/services/report-teaching.service";

async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const range = parseRange({ from: sp.get("from"), to: sp.get("to") });
    if (!range) return error("BAD_REQUEST", "from / to 缺失或非法", 400);
    let campusId: string | undefined;
    try {
      campusId = resolveCampusFilter(ctx, sp.get("campusId"));
    } catch (e) {
      if (e instanceof CampusForbiddenError) return error("FORBIDDEN", e.message, 403);
      throw e;
    }
    const scope = getDataScope({ isSuperAdmin: ctx.isSuperAdmin, roles: ctx.roles });
    const teacherUserId = scope === "teacher" ? ctx.userId : sp.get("teacherUserId") || undefined;
    const data = await getTeacherEfficiency({ range, teacherUserId, campusId });
    return success(data);
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "查询教师人效失败", 500);
  }
}

export const GET = withAuth(handleGet, { permission: "reports.teaching:read" });
