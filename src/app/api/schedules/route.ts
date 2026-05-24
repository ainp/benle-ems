import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { createScheduleSchema, scheduleQuerySchema } from "@/schemas/class";
import { createSchedule, querySchedules } from "@/services/schedule.service";
import { success, paginated, error } from "@/lib/api-response";
import { getDataScope } from "@/lib/data-scope";

async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;

    // teacher 角色强制过滤为自己的排课（teacherId 已是 scheduleQuerySchema 支持的字段）
    const scope = getDataScope(ctx);
    const teacherId = scope === "teacher"
      ? ctx.userId
      : sp.get("teacherId") || undefined;

    const parsed = scheduleQuerySchema.safeParse({
      campusId: sp.get("campusId") || undefined,
      classId: sp.get("classId") || undefined,
      teacherId,
      startDate: sp.get("startDate") || undefined,
      endDate: sp.get("endDate") || undefined,
      status: sp.get("status") || undefined,
      page: sp.get("page") || undefined,
      pageSize: sp.get("pageSize") || undefined,
    });

    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const result = await querySchedules(parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询排课失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createScheduleSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const { schedule, studentWarnings, holidayWarnings } = await createSchedule(parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success({ ...schedule, studentWarnings, holidayWarnings });
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建排课失败";
    if ((e as Error).message.includes("冲突") || (e as Error).message.includes("强制停课")) {
      return error("CONFLICT", (e as Error).message, 409);
    }
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "classes:read" });
export const POST = withAuth(handlePost, { permission: "classes:write" });
