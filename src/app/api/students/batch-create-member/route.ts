import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";

/**
 * POST /api/students/batch-create-member
 * 批量为有手机号但无家长账号的学生创建 MemberUser
 */
async function handlePost(_request: NextRequest, _ctx: AuthContext) {
  try {
    // 查找所有有手机号但无 memberUserId 的学生
    const students = await prisma.student.findMany({
      where: {
        mobile: { not: null },
        memberUserId: null,
        deletedAt: null,
      },
      select: { id: true, name: true, mobile: true },
    });

    if (students.length === 0) {
      return success({ created: 0, linked: 0, message: "没有需要处理的学生" });
    }

    let created = 0;
    let linked = 0;

    for (const student of students) {
      if (!student.mobile) continue;

      // 检查是否已有同手机号的 MemberUser
      const existing = await prisma.memberUser.findFirst({
        where: { mobile: student.mobile, status: 1 },
      });

      if (existing) {
        // 直接关联已有的 MemberUser
        await prisma.student.update({
          where: { id: student.id },
          data: { memberUserId: existing.id },
        });
        linked++;
      } else {
        // 创建新 MemberUser 并关联
        const member = await prisma.memberUser.create({
          data: { mobile: student.mobile, name: `${student.name}家长` },
        });
        await prisma.student.update({
          where: { id: student.id },
          data: { memberUserId: member.id },
        });
        created++;
      }
    }

    return success({
      created,
      linked,
      total: created + linked,
      message: `处理完成：新建 ${created} 个，关联已有 ${linked} 个`,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "批量创建失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "students:write" });
