import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { generateParentBindQrCode } from "@/services/wechat-bind.service";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/students/[id]/parent-bindqr — 生成家长微信绑定二维码 */
async function handleGet(_request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;

    // 查学生及其关联的 MemberUser
    const student = await prisma.student.findUnique({
      where: { id, deletedAt: null },
      select: {
        id: true,
        name: true,
        mobile: true,
        memberUserId: true,
        memberUser: { select: { id: true, wechatMpOpenId: true } },
      },
    });

    if (!student) {
      return error("NOT_FOUND", "学生不存在", 404);
    }

    // 如果已绑定微信，返回绑定状态
    if (student.memberUser?.wechatMpOpenId) {
      return success({ bound: true, memberUserId: student.memberUserId });
    }

    // 如果没有 MemberUser，自动创建（用学生手机号）
    let memberUserId = student.memberUserId;
    if (!memberUserId) {
      const member = await prisma.memberUser.create({
        data: { mobile: student.mobile, name: `${student.name}家长` },
      });
      await prisma.student.update({
        where: { id },
        data: { memberUserId: member.id },
      });
      memberUserId = member.id;
    }

    // 生成二维码
    const result = await generateParentBindQrCode(memberUserId);

    return success({
      bound: false,
      memberUserId,
      qrcodeUrl: result.qrcodeUrl,
      expireSeconds: result.expireSeconds,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "生成二维码失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "students:write" });
