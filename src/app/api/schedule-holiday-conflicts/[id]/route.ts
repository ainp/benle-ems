import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import {
  cancelScheduleForHoliday,
  setScheduleConflictDismissed,
} from "@/services/holiday-conflict.service";

/**
 * POST /api/schedule-holiday-conflicts/:id  body: { action: "cancel" | "dismiss" | "undismiss" }
 *  cancel    → 取消该排课（status=2）
 *  dismiss   → 标记 admin 已确认，下次扫描跳过
 *  undismiss → 取消忽略，重新出现在清单
 */
async function handlePost(
  request: NextRequest,
  ctx: AuthContext,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const body = (await request.json()) as { action?: string };
    if (!body.action) return error("VALIDATION_ERROR", "缺少 action");
    const orgScope = { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll };

    if (body.action === "cancel") {
      await cancelScheduleForHoliday(id, orgScope);
    } else if (body.action === "dismiss") {
      await setScheduleConflictDismissed(id, true, orgScope);
    } else if (body.action === "undismiss") {
      await setScheduleConflictDismissed(id, false, orgScope);
    } else {
      return error("VALIDATION_ERROR", `未知 action：${body.action}`);
    }
    return success({ id, action: body.action });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "操作失败";
    return error("INTERNAL_ERROR", msg, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "settings:write" });
