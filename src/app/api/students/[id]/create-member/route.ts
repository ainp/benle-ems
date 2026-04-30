import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/students/[id]/create-member
 * 为学生创建家长账号（MemberUser）
 */
async function handlePost(_request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;

    const student = await prisma.student.findUnique({
      where: { id, deletedAt: null },
      select: { id: true, name: true, mobile: true, memberUserId: true },
    });

    if (!student) return error("NOT_FOUND", "学生不存在", 404);

    // 已有家长账号
    if (student.memberUserId) {
      return success({ created: false, memberUserId: student.memberUserId, message: "已有家长账号" });
    }

    // 有手机号时检查是否已有同手机号的 MemberUser（避免重复）
    if (student.mobile) {
      const existing = await prisma.memberUser.findFirst({
        where: { mobile: student.mobile, status: 1 },
      });
      if (existing) {
        await prisma.student.update({
          where: { id },
          data: { memberUserId: existing.id },
        });
        return success({ created: false, memberUserId: existing.id, message: "已关联同手机号家长账号" });
      }
    }

    // 创建新 MemberUser
    const member = await prisma.memberUser.create({
      data: { mobile: student.mobile, name: `${student.name}家长` },
    });
    await prisma.student.update({
      where: { id },
      data: { memberUserId: member.id },
    });

    return success({ created: true, memberUserId: member.id });
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "students:write" });
