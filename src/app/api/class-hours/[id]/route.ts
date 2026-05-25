import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { getClassHourById } from "@/services/class-hour.service";
import { success, error, notFound } from "@/lib/api-response";
import { getDataScope } from "@/lib/data-scope";
import { canAccessCampus } from "@/lib/campus-scope";
import { prisma } from "@/lib/prisma";

type RouteParams = { params: Promise<{ id: string }> };

/** 检查当前用户是否有权访问该课时记录 */
async function checkClassHourAccess(
  classHour: { campusId: string; studentId: string },
  ctx: AuthContext
): Promise<string | null> {
  const scope = getDataScope(ctx);
  if (scope === "all") return null;
  if (scope === "campus" && !canAccessCampus(ctx, classHour.campusId)) {
    return "无权访问其他校区的课时记录";
  }
  if (scope === "sales") {
    // 检查学生是否是自己名下的
    const lead = await prisma.lead.findFirst({
      where: { studentId: classHour.studentId, salesUserId: ctx.userId },
    });
    if (!lead) return "无权访问其他顾问名下学生的课时";
  }
  if (scope === "teacher") {
    // 检查学生是否在自己任教的班级中
    const attendance = await prisma.attendance.findFirst({
      where: {
        studentId: classHour.studentId,
        schedule: {
          class: {
            teachers: { some: { userId: ctx.userId } },
          },
        },
      },
    });
    if (!attendance) return "无权访问非本班学生的课时";
  }
  return null;
}

/** GET /api/class-hours/[id] — 课时详情（含 Ledger + 调整记录） */
async function handleGet(_request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const classHour = await getClassHourById(id, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    if (!classHour) return notFound("课时记录不存在");

    const denied = await checkClassHourAccess(classHour, ctx);
    if (denied) return error("FORBIDDEN", denied, 403);

    return success(classHour);
  } catch (e) {
    return error("INTERNAL_ERROR", "获取课时详情失败", 500);
  }
}

export const GET = withAuth(handleGet, { permission: "class-hours:read" });
