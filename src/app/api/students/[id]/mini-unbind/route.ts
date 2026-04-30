import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * POST /api/students/[id]/mini-unbind
 * 解绑家长小程序
 */
async function handlePost(_request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;

    const student = await prisma.student.findUnique({
      where: { id, deletedAt: null },
      select: { memberUserId: true, memberUser: { select: { wechatMiniOpenId: true } } },
    });

    if (!student) return error("NOT_FOUND", "学生不存在", 404);
    if (!student.memberUserId || !student.memberUser?.wechatMiniOpenId) {
      return error("VALIDATION_ERROR", "该学生家长未绑定小程序");
    }

    await prisma.memberUser.update({
      where: { id: student.memberUserId },
      data: { wechatMiniOpenId: null },
    });

    return success({ unbound: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : "解绑失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "students:write" });
