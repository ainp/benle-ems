/**
 * 家长账号绑定 API
 * POST { code, mobile } → 通过手机号匹配 MemberUser → 绑定微信 → 签发JWT
 *
 * 家长不需要密码，通过手机号匹配即可（MemberUser 没有密码字段）
 */

import { NextRequest } from "next/server";
import { code2Session } from "@/lib/wechat";
import { signMiniToken } from "@/lib/mini-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { code, mobile } = body;

    if (!code || !mobile) {
      return error("INVALID_PARAMS", "缺少必要参数");
    }

    // 用 code 换取 openid + unionid
    const sessionResult = await code2Session(code);
    const { openid, unionid } = sessionResult;

    // 通过手机号查找家长
    const member = await prisma.memberUser.findFirst({
      where: { mobile, status: 1 },
      include: {
        students: { where: { deletedAt: null }, select: { id: true } },
      },
    });

    if (!member) {
      return error("USER_NOT_FOUND", "未找到该手机号对应的家长账号，请联系学校确认");
    }

    // 绑定微信
    await prisma.memberUser.update({
      where: { id: member.id },
      data: {
        wechatMiniOpenId: openid,
        ...(unionid ? { wechatUnionId: unionid } : {}),
      },
    });

    // 签发 JWT
    const token = await signMiniToken({
      userId: member.id,
      userType: "parent",
      roles: ["parent"],
      campusIds: [],
      studentIds: member.students.map((s) => s.id),
    });

    return success({ token, userType: "parent" });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[家长绑定] 失败:", msg);
    return error("BIND_ERROR", msg, 500);
  }
}
