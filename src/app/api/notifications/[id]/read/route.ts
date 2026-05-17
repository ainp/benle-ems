import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, serverError } from "@/lib/api-response";
import { markNotificationRead } from "@/services/notification.service";

type RouteParams = { params: Promise<{ id: string }> };

/** PATCH /api/notifications/[id]/read — 标记单条已读（行级校验 userId 必须是自己） */
async function handlePatch(_request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    return success(await markNotificationRead(id, { userId: ctx.userId }));
  } catch (e) {
    return serverError(e, "操作失败");
  }
}

export const PATCH = withAuth(handlePatch);
