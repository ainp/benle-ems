/**
 * GET /api/wechat/mini/my-classes
 * 获取当前老师任教的班级列表
 */

import { NextRequest } from "next/server";
import { withMiniAuth, type MiniAuthContext } from "@/lib/mini-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";

async function handleGet(_request: NextRequest, ctx: MiniAuthContext) {
  try {
    if (ctx.userType !== "staff") {
      return error("FORBIDDEN", "仅员工可访问", 403);
    }

    const classTeachers = await prisma.classTeacher.findMany({
      where: { userId: ctx.userId },
      include: {
        class: {
          select: {
            id: true,
            name: true,
            status: true,
            campusId: true,
            campus: { select: { name: true } },
            _count: {
              select: {
                homeworks: { where: { deletedAt: null } },
              },
            },
          },
        },
      },
    });

    const classes = classTeachers
      .filter((ct) => ct.class.status === 1)
      .map((ct) => ({
        id: ct.class.id,
        name: ct.class.name,
        campusName: ct.class.campus?.name || "",
        teacherType: ct.type, // 1=主讲 2=助教
        homeworkCount: ct.class._count.homeworks,
      }));

    return success(classes);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withMiniAuth(handleGet);
