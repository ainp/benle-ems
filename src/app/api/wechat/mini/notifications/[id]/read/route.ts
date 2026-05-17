import { NextRequest } from "next/server";
import { withMiniAuth, type MiniAuthContext } from "@/lib/mini-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/** PATCH /api/wechat/mini/notifications/[id]/read — 小程序端标记单条已读（行级校验） */
async function handlePatch(_request: NextRequest, ctx: MiniAuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const n = await prisma.notification.findUnique({
      where: { id },
      select: { userId: true, memberUserId: true, readAt: true },
    });
    if (!n) return error("NOT_FOUND", "消息不存在", 404);
    const owner = ctx.userType === "parent" ? n.memberUserId : n.userId;
    if (owner !== ctx.userId) return error("FORBIDDEN", "无权操作他人的消息", 403);
    if (n.readAt) return success({ updated: false });

    await prisma.notification.update({ where: { id }, data: { readAt: new Date() } });
    return success({ updated: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : "操作失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const PATCH = withMiniAuth(handlePatch);
