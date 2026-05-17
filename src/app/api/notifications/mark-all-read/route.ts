import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";

/** POST /api/notifications/mark-all-read — 一键全部已读（仅自己 userId 范围） */
async function handlePost(_request: NextRequest, ctx: AuthContext) {
  try {
    const result = await prisma.notification.updateMany({
      where: { userId: ctx.userId, readAt: null },
      data: { readAt: new Date() },
    });
    return success({ updated: result.count });
  } catch (e) {
    const message = e instanceof Error ? e.message : "操作失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost);
