import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { batchCreateRemedialSchema } from "@/schemas/class";
import { batchCreateRemedial } from "@/services/remedial.service";
import { sendRemedialNotification } from "@/services/wechat-notification.service";
import { success, error } from "@/lib/api-response";

/** POST /api/remedials/batch — 批量安排插班补课到同一目标排课 */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = batchCreateRemedialSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const result = await batchCreateRemedial(parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    // 异步发送家长通知
    for (const id of result.ids) void sendRemedialNotification(id);
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "批量安排失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "classes:write" });
