/**
 * 小程序账号绑定 API（unionId 匹配不上时的备选方案）
 * POST { code, username, password } → 验证密码 → 绑定微信
 */

import { NextRequest } from "next/server";
import { compare } from "bcryptjs";
import { code2Session } from "@/lib/wechat";
import { signMiniToken } from "@/lib/mini-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { code, username, password } = body;

    if (!code || !username || !password) {
      return error("INVALID_PARAMS", "缺少必要参数");
    }

    // 用 code 换取 openid + unionid
    const sessionResult = await code2Session(code);
    const { openid, unionid } = sessionResult;

    // 查找用户并验证密码
    const user = await prisma.user.findFirst({
      where: {
        username,
        deletedAt: null,
        status: 1,
      },
      include: {
        userRoles: { include: { role: { select: { code: true } } } },
        userCampuses: { select: { campusId: true } },
      },
    });

    if (!user) {
      return error("USER_NOT_FOUND", "用户名不存在或已停用");
    }

    const isValid = await compare(password, user.passwordHash);
    if (!isValid) {
      return error("WRONG_PASSWORD", "密码错误");
    }

    // 检查该 openid 是否已被其他用户绑定
    const existingBind = await prisma.user.findUnique({
      where: { wechatMiniOpenId: openid },
      select: { id: true },
    });

    if (existingBind && existingBind.id !== user.id) {
      return error("ALREADY_BOUND", "该微信已绑定其他账号");
    }

    // 绑定微信
    await prisma.user.update({
      where: { id: user.id },
      data: {
        wechatMiniOpenId: openid,
        ...(unionid ? { wechatUnionId: unionid } : {}),
      },
    });

    // 签发 JWT
    const token = await signMiniToken({
      userId: user.id,
      roles: user.userRoles.map((ur) => ur.role.code),
      campusIds: user.userCampuses.map((uc) => uc.campusId),
    });

    return success({ token });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[小程序绑定] 失败:", msg);
    return error("BIND_ERROR", msg, 500);
  }
}
