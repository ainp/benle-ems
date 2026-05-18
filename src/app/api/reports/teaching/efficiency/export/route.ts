import { NextRequest, NextResponse } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { error } from "@/lib/api-response";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";
import { getDataScope } from "@/lib/data-scope";
import { parseRange } from "@/lib/date-range";
import { getTeacherEfficiency, type TeacherEfficiencyRow } from "@/services/report-teaching.service";
import { streamWorkbookToResponse, ymd } from "@/lib/export-xlsx";

async function handleGet(request: NextRequest, ctx: AuthContext): Promise<NextResponse> {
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
    const rows = await getTeacherEfficiency({ range, teacherUserId, campusId });
    return streamWorkbookToResponse<TeacherEfficiencyRow>(
      rows,
      [
        { key: "teacherName", header: "教师", width: 16 },
        { key: "scheduleCount", header: "排课数", width: 10 },
        { key: "totalDeduct", header: "上课课时", width: 12 },
        { key: "attendanceCount", header: "已点名人次", width: 14 },
        { key: "presentCount", header: "到课人次", width: 12 },
        { key: "uniqueStudentCount", header: "覆盖学生数", width: 14 },
        { key: "pendingHomework", header: "待批作业", width: 12 },
      ],
      {
        sheetName: "教师人效",
        filename: `教师人效-${ymd(range.from)}-${ymd(range.to)}`,
        meta: [
          { label: "报表名称", value: "教师人效" },
          { label: "统计周期", value: `${ymd(range.from)} ~ ${ymd(range.to)}` },
          { label: "校区范围", value: campusId ?? "全部可见校区" },
        ],
      },
    );
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "导出教师人效失败", 500);
  }
}

export const GET = withAuth(handleGet, { permission: "reports.export:write" });
