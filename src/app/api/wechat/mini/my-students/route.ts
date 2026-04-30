/**
 * GET /api/wechat/mini/my-students
 * 获取家长关联的学生列表（含基本信息）
 */

import { NextRequest } from "next/server";
import { withMiniAuth, type MiniAuthContext } from "@/lib/mini-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";

async function handleGet(_request: NextRequest, ctx: MiniAuthContext) {
  try {
    if (ctx.userType !== "parent") {
      return error("FORBIDDEN", "仅家长可访问", 403);
    }

    const students = await prisma.student.findMany({
      where: {
        memberUserId: ctx.userId,
        deletedAt: null,
      },
      select: {
        id: true,
        name: true,
        nickname: true,
        avatar: true,
        gender: true,
        campus: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "asc" },
    });

    return success(students);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withMiniAuth(handleGet);
