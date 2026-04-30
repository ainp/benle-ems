import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/students/[id]/mini-bindstatus
 * 查询学生家长的小程序绑定状态
 */
async function handleGet(_request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;

    const student = await prisma.student.findUnique({
      where: { id, deletedAt: null },
      select: {
        id: true,
        mobile: true,
        memberUserId: true,
        memberUser: {
          select: {
            id: true,
            mobile: true,
            wechatMiniOpenId: true,
          },
        },
      },
    });

    if (!student) return error("NOT_FOUND", "学生不存在", 404);

    // 无家长账号
    if (!student.memberUserId || !student.memberUser) {
      return success({
        status: "no_member", // 无家长账号
        mobile: student.mobile,
      });
    }

    // 有家长账号但未绑定小程序
    if (!student.memberUser.wechatMiniOpenId) {
      // 脱敏手机号
      const mobile = student.memberUser.mobile || student.mobile || "";
      const maskedMobile = mobile.length === 11
        ? `${mobile.slice(0, 3)}****${mobile.slice(7)}`
        : mobile;
      return success({
        status: "unbound", // 有账号未绑定
        mobile: maskedMobile,
      });
    }

    // 已绑定
    return success({
      status: "bound",
      mobile: student.memberUser.mobile,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "students:read" });
