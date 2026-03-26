/**
 * 小程序登录 API
 * POST { code } → code2Session → 匹配系统用户 → 签发JWT
 */

import { NextRequest } from "next/server";
import { code2Session } from "@/lib/wechat";
import { signMiniToken } from "@/lib/mini-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";

const USER_INCLUDE = {
  userRoles: { include: { role: { select: { code: true } } } },
  userCampuses: { select: { campusId: true } },
} as const;

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { code } = body;

    if (!code) {
      return error("INVALID_PARAMS", "缺少 code 参数");
    }

    // 用 code 换取 openid + unionid
    const sessionResult = await code2Session(code);
    const { openid, unionid } = sessionResult;

    // 优先通过 unionId 匹配（开放平台绑定后可用）
    let user = unionid
      ? await prisma.user.findUnique({
          where: { wechatUnionId: unionid },
          include: USER_INCLUDE,
        })
      : null;

    // 也尝试通过小程序 openid 匹配
    if (!user) {
      user = await prisma.user.findUnique({
        where: { wechatMiniOpenId: openid },
        include: USER_INCLUDE,
      });
    }

    if (!user) {
      // 未匹配到系统用户 → 需要手动绑定
      return success({ needBind: true });
    }

    // 检查用户状态
    if (user.status !== 1 || user.deletedAt) {
      return error("USER_DISABLED", "账号已停用或删除");
    }

    // 自动写入小程序 openid（如果还没有）
    if (!user.wechatMiniOpenId) {
      await prisma.user.update({
        where: { id: user.id },
        data: {
          wechatMiniOpenId: openid,
          ...(unionid ? { wechatUnionId: unionid } : {}),
        },
      });
    }

    // 签发 JWT
    const token = await signMiniToken({
      userId: user.id,
      roles: user.userRoles.map((ur) => ur.role.code),
      campusIds: user.userCampuses.map((uc) => uc.campusId),
    });

    return success({ token, needBind: false });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[小程序登录] 失败:", msg);
    return error("LOGIN_ERROR", msg, 500);
  }
}
