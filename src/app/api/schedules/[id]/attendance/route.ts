import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { batchAttendanceSchema } from "@/schemas/class";
import { batchAttendance } from "@/services/schedule.service";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/schedules/[id]/attendance — 批量考勤点名 */
async function handlePost(request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    const parsed = batchAttendanceSchema.safeParse({ ...body, scheduleId: id });
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const results = await batchAttendance(parsed.data);
    return success(results);
  } catch (e) {
    const message = e instanceof Error ? e.message : "考勤失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "classes:write" });
