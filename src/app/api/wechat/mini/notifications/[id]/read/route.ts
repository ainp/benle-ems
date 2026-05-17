import { NextRequest } from "next/server";
import { withMiniAuth, type MiniAuthContext } from "@/lib/mini-auth";
import { success, serverError } from "@/lib/api-response";
import { markNotificationRead } from "@/services/notification.service";

type RouteParams = { params: Promise<{ id: string }> };

/** PATCH /api/wechat/mini/notifications/[id]/read — 小程序端标记单条已读（行级校验） */
async function handlePatch(_request: NextRequest, ctx: MiniAuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const owner = ctx.userType === "parent" ? { memberUserId: ctx.userId } : { userId: ctx.userId };
    return success(await markNotificationRead(id, owner));
  } catch (e) {
    return serverError(e, "操作失败");
  }
}

export const PATCH = withMiniAuth(handlePatch);
