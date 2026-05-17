import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/** PATCH /api/notifications/[id]/read — 标记单条已读（行级校验 userId 必须是自己） */
async function handlePatch(_request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const n = await prisma.notification.findUnique({ where: { id }, select: { userId: true, readAt: true } });
    if (!n) return error("NOT_FOUND", "消息不存在", 404);
    if (n.userId !== ctx.userId) return error("FORBIDDEN", "无权操作他人的消息", 403);
    if (n.readAt) return success({ updated: false }); // 已读幂等

    await prisma.notification.update({ where: { id }, data: { readAt: new Date() } });
    return success({ updated: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : "操作失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const PATCH = withAuth(handlePatch);
