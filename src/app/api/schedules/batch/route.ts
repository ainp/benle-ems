import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { batchScheduleSchema } from "@/schemas/class";
import { batchCreateSchedules } from "@/services/schedule.service";
import { success, error } from "@/lib/api-response";

/** POST /api/schedules/batch — 基于班级属性批量生成排课 */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = batchScheduleSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const result = await batchCreateSchedules(parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "批量排课失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "classes:write" });
