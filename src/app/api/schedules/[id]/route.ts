import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { getScheduleById, cancelSchedule, updateSchedule } from "@/services/schedule.service";
import { success, error, notFound } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

async function handleGet(_request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const schedule = await getScheduleById(id, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    if (!schedule) return notFound("排课不存在");
    return success(schedule);
  } catch (e) {
    return error("INTERNAL_ERROR", "获取排课详情失败", 500);
  }
}

/** PUT 用于取消排课 */
async function handlePut(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    const orgScope = { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll };
    if (body._action === "cancel") {
      const result = await cancelSchedule(id, orgScope);
      return success(result);
    }
    if (body._action === "edit") {
      const result = await updateSchedule(id, {
        scheduleDate: body.scheduleDate,
        startTime: body.startTime,
        endTime: body.endTime,
      }, orgScope);
      return success(result);
    }
    return error("VALIDATION_ERROR", "不支持的操作");
  } catch (e) {
    const message = e instanceof Error ? e.message : "操作失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "classes:read" });
export const PUT = withAuth(handlePut, { permission: "classes:write" });
