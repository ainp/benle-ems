/**
 * 小程序账号注销 — 用户主动解除微信与账号绑定，并删除手机号关联（合规 3.4.1）
 */

import { NextRequest } from "next/server";
import { withMiniAuth, type MiniAuthContext } from "@/lib/mini-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";

async function handlePost(_request: NextRequest, ctx: MiniAuthContext) {
  try {
    if (ctx.userType === "parent") {
      // 家长注销：清除 MemberUser 微信绑定 + 手机号
      await prisma.memberUser.update({
        where: { id: ctx.userId },
        data: {
          wechatMpOpenId: null,
          wechatMiniOpenId: null,
          wechatUnionId: null,
          mobile: null,
        },
      });
    } else {
      // 员工注销：清除 User 微信绑定（保留员工账号本身，仅解除微信）
      await prisma.user.update({
        where: { id: ctx.userId },
        data: {
          wechatMpOpenId: null,
          wechatMiniOpenId: null,
          wechatUnionId: null,
        },
      });
    }
    return success({ message: "账号已注销，相关数据已删除" });
  } catch (e) {
    const message = e instanceof Error ? e.message : "注销失败";
    return error("UNBIND_ERROR", message, 500);
  }
}

export const POST = withMiniAuth(handlePost);
