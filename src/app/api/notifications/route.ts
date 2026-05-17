import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";

/** GET /api/notifications — 我的站内消息列表（员工视角，按 userId 过滤） */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const url = new URL(request.url);
    const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10));
    const pageSize = Math.min(50, Math.max(1, parseInt(url.searchParams.get("pageSize") || "20", 10)));
    const type = url.searchParams.get("type");
    const onlyUnread = url.searchParams.get("onlyUnread") === "true";

    const where = {
      userId: ctx.userId,
      ...(type ? { type } : {}),
      ...(onlyUnread ? { readAt: null } : {}),
    };

    const [list, total, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.notification.count({ where }),
      prisma.notification.count({ where: { userId: ctx.userId, readAt: null } }),
    ]);

    return success({ items: list, unreadCount }, { total, page, pageSize });
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet);
