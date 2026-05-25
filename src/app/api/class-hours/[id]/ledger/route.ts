import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { ledgerQuerySchema } from "@/schemas/class-hour";
import { queryLedger, getClassHourById } from "@/services/class-hour.service";
import { paginated, error, notFound } from "@/lib/api-response";
import { getDataScope } from "@/lib/data-scope";
import { canAccessCampus } from "@/lib/campus-scope";
import { prisma } from "@/lib/prisma";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/class-hours/[id]/ledger — 课时变更日志 */
async function handleGet(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;

    const orgScope = { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll };
    // 先检查父课时记录的访问权限
    const classHour = await getClassHourById(id, orgScope);
    if (!classHour) return notFound("课时记录不存在");

    const scope = getDataScope(ctx);
    if (scope === "campus" && !canAccessCampus(ctx, classHour.campusId)) {
      return error("FORBIDDEN", "无权访问其他校区的课时日志", 403);
    }
    if (scope === "sales") {
      const lead = await prisma.lead.findFirst({
        where: { studentId: classHour.studentId, salesUserId: ctx.userId },
      });
      if (!lead) return error("FORBIDDEN", "无权访问其他顾问名下学生的课时日志", 403);
    }
    if (scope === "teacher") {
      const attendance = await prisma.attendance.findFirst({
        where: {
          studentId: classHour.studentId,
          schedule: { class: { teachers: { some: { userId: ctx.userId } } } },
        },
      });
      if (!attendance) return error("FORBIDDEN", "无权访问非本班学生的课时日志", 403);
    }

    const sp = request.nextUrl.searchParams;
    const parsed = ledgerQuerySchema.safeParse({
      classHourId: id,
      page: sp.get("page"),
      pageSize: sp.get("pageSize"),
    });

    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const result = await queryLedger(parsed.data, orgScope);
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询日志失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "class-hours:read" });
