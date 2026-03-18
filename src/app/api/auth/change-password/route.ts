import { NextRequest } from "next/server";
import { hash } from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { success, error } from "@/lib/api-response";

/** 密码规则：至少6位，必须包含字母和数字 */
const PASSWORD_REGEX = /^(?=.*[a-zA-Z])(?=.*\d).{6,}$/;

export async function POST(request: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return error("UNAUTHORIZED", "请先登录", 401);
    }

    const body = await request.json();
    const { newPassword, confirmPassword } = body;

    if (!newPassword || !confirmPassword) {
      return error("VALIDATION_ERROR", "请输入新密码和确认密码");
    }
    if (newPassword !== confirmPassword) {
      return error("VALIDATION_ERROR", "两次输入的密码不一致");
    }
    if (!PASSWORD_REGEX.test(newPassword)) {
      return error("VALIDATION_ERROR", "密码至少6位，必须包含字母和数字");
    }

    const passwordHash = await hash(newPassword, 12);
    await prisma.user.update({
      where: { id: session.user.id },
      data: {
        passwordHash,
        mustChangePassword: false,
        credentialVersion: { increment: 1 },
      },
    });

    return success({ message: "密码修改成功，请重新登录" });
  } catch (e) {
    const message = e instanceof Error ? e.message : "修改失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}
