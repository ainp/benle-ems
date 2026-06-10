/**
 * 小程序账号绑定 API（unionId 匹配不上时的备选方案）
 * POST { code, username, password } → 验证密码 → 绑定微信
 */

import { NextRequest } from "next/server";
import { createHash } from "crypto";
import { compare } from "bcryptjs";
import { code2Session } from "@/lib/wechat";
import { signMiniToken } from "@/lib/mini-auth";
import { prisma } from "@/lib/prisma";
import { success, error } from "@/lib/api-response";
import { checkRateLimit } from "@/lib/rate-limit";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { code, username, password } = body;

    if (!code || !username || !password) {
      return error("INVALID_PARAMS", "缺少必要参数");
    }

    // 限流（P3-6 + Codex P2）：密码绑定端点防离线撞库。双桶——
    //   ① 全局 IP 桶（20 次/5 分钟）：防同 IP 换不同 username 横向枚举
    //   ② IP+username 桶（5 次/5 分钟）：单账号撞库；username 归一化 + SHA-256 入 key（防 PII 落 Redis + 大小写绕过）
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    const userKey = createHash("sha256").update(String(username).trim().toLowerCase()).digest("hex").slice(0, 16);
    const ipOk = await checkRateLimit(`binduser:ip:${ip}`, 20, 300);
    const userOk = await checkRateLimit(`binduser:u:${ip}:${userKey}`, 5, 300);
    if (!ipOk || !userOk) {
      return error("RATE_LIMITED", "尝试过于频繁，请 5 分钟后再试", 429);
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

    // 绑定微信（同一微信可绑定多个用户）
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
      userType: "staff",
      roles: user.userRoles.map((ur) => ur.role.code),
      campusIds: user.userCampuses.map((uc) => uc.campusId),
    });

    return success({ token, userType: "staff" });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[小程序绑定] 失败:", msg);
    return error("BIND_ERROR", msg, 500);
  }
}
