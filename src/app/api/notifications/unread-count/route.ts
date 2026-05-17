import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, serverError } from "@/lib/api-response";

/** GET /api/notifications/unread-count — 我的未读数（用于顶栏铃铛角标） */
async function handleGet(_request: NextRequest, ctx: AuthContext) {
  try {
    const unreadCount = await prisma.notification.count({
      where: { userId: ctx.userId, readAt: null },
    });
    return success({ unreadCount });
  } catch (e) {
    return serverError(e, "查询失败");
  }
}

export const GET = withAuth(handleGet);
