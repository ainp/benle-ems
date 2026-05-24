import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { batchAttendanceSchema } from "@/schemas/class";
import { batchAttendance, modifyAttendance, revokeAttendance } from "@/services/schedule-attendance";
import { sendAttendanceNotifications } from "@/services/wechat-notification.service";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/schedules/[id]/attendance — 获取排课的考勤记录 */
async function handleGet(_request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const attendances = await prisma.attendance.findMany({
      where: { scheduleId: id },
      include: {
        student: { select: { id: true, name: true, mobile: true } },
        remedials: { where: { status: { in: [0, 1] } }, select: { id: true, status: true } },
      },
      orderBy: { createdAt: "asc" },
    });
    return success(attendances);
  } catch (e) {
    const message = e instanceof Error ? e.message : "获取考勤记录失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** POST /api/schedules/[id]/attendance — 批量考勤点名 */
async function handlePost(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    const parsed = batchAttendanceSchema.safeParse({ ...body, scheduleId: id });
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const results = await batchAttendance(parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    // 异步发送家长考勤通知（不阻塞响应）
    void sendAttendanceNotifications(id, results);
    return success(results);
  } catch (e) {
    const message = e instanceof Error ? e.message : "考勤失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** PUT /api/schedules/[id]/attendance — 修改/撤销考勤 */
async function handlePut(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();

    const orgScope = { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll };
    if (body._action === "modify") {
      if (!body.attendanceId || !body.newStatus) {
        return error("VALIDATION_ERROR", "缺少 attendanceId 或 newStatus");
      }
      const result = await modifyAttendance(body.attendanceId, body.newStatus, orgScope, ctx.userId);
      return success(result);
    }

    if (body._action === "revoke") {
      const result = await revokeAttendance(id, orgScope, ctx.userId);
      return success(result);
    }

    return error("VALIDATION_ERROR", "不支持的操作");
  } catch (e) {
    const message = e instanceof Error ? e.message : "操作失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "classes:read" });
export const POST = withAuth(handlePost, { permission: "classes:write" });
export const PUT = withAuth(handlePut, { permission: "classes:write" });
