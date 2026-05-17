import { NextRequest } from "next/server";
import { withMiniAuth, type MiniAuthContext } from "@/lib/mini-auth";
import { prisma } from "@/lib/prisma";
import { success, serverError, parsePagination } from "@/lib/api-response";

/** GET /api/wechat/mini/notifications — 小程序我的站内消息 */
async function handleGet(request: NextRequest, ctx: MiniAuthContext) {
  try {
    const url = new URL(request.url);
    const { page, pageSize, skip } = parsePagination(url.searchParams);
    const onlyUnread = url.searchParams.get("onlyUnread") === "true";

    const ownerWhere = ctx.userType === "parent" ? { memberUserId: ctx.userId } : { userId: ctx.userId };
    const where = { ...ownerWhere, ...(onlyUnread ? { readAt: null } : {}) };

    const [list, total, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip,
        take: pageSize,
      }),
      prisma.notification.count({ where }),
      prisma.notification.count({ where: { ...ownerWhere, readAt: null } }),
    ]);

    return success({ items: list, unreadCount }, { total, page, pageSize });
  } catch (e) {
    return serverError(e, "查询失败");
  }
}

export const GET = withMiniAuth(handleGet);
