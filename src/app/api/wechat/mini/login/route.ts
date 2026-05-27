/**
 * 小程序登录 API
 * POST { code } → code2Session → 匹配系统用户或家长 → 签发JWT
 *
 * 匹配顺序：
 * 1. User（员工） — unionId → wechatMiniOpenId
 * 2. MemberUser（家长） — unionId → wechatMiniOpenId
 * 3. 均未匹配 → needBind: true
 */

import { NextRequest } from "next/server";
import { code2Session } from "@/lib/wechat";
import { signMiniToken } from "@/lib/mini-auth";
import { prisma } from "@/lib/prisma";
import { runWithRlsBypass } from "@/lib/prisma-rls-context";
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

    // JWT 签发前无登录 org 上下文；MemberUser 关联 join 到 students（RLS 表）。
    // 必须 runWithRlsBypass，否则 M2.6 阶段6 deny 后 students 关联被过滤为空、
    // 家长登录后看不到孩子（注意：顶层 model 是 MemberUser，影子监控通道 C 看不到此漏报）。
    return await runWithRlsBypass(async () => {
      // 用 code 换取 openid + unionid
      const sessionResult = await code2Session(code);
      const { openid, unionid } = sessionResult;

      // ========== 1. 尝试匹配 User（员工：老师/管理员） ==========

      let user = unionid
        ? await prisma.user.findFirst({
            where: { wechatUnionId: unionid, deletedAt: null },
            include: USER_INCLUDE,
          })
        : null;

      if (!user) {
        user = await prisma.user.findFirst({
          where: { wechatMiniOpenId: openid, deletedAt: null },
          include: USER_INCLUDE,
        });
      }

      if (user) {
        if (user.status !== 1) {
          return error("USER_DISABLED", "账号已停用");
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

        const token = await signMiniToken({
          userId: user.id,
          userType: "staff",
          roles: user.userRoles.map((ur) => ur.role.code),
          campusIds: user.userCampuses.map((uc) => uc.campusId),
        });

        return success({ token, needBind: false, userType: "staff" });
      }

      // ========== 2. 尝试匹配 MemberUser（家长） ==========

      let member = unionid
        ? await prisma.memberUser.findFirst({
            where: { wechatUnionId: unionid, status: 1 },
            include: { students: { where: { deletedAt: null }, select: { id: true } } },
          })
        : null;

      if (!member) {
        member = await prisma.memberUser.findFirst({
          where: { wechatMiniOpenId: openid, status: 1 },
          include: { students: { where: { deletedAt: null }, select: { id: true } } },
        });
      }

      if (member) {
        // 自动写入小程序 openid
        if (!member.wechatMiniOpenId) {
          await prisma.memberUser.update({
            where: { id: member.id },
            data: {
              wechatMiniOpenId: openid,
              ...(unionid ? { wechatUnionId: unionid } : {}),
            },
          });
        }

        // 同手机号可能有多条 memberUser（一家长多孩子 / 员工兼家长），合并 studentIds
        // 让一次登录看到该手机号下全部孩子
        let studentIds = member.students.map((s) => s.id);
        if (member.mobile) {
          const siblings = await prisma.memberUser.findMany({
            where: { mobile: member.mobile, status: 1, id: { not: member.id } },
            select: { students: { where: { deletedAt: null }, select: { id: true } } },
          });
          const extra = siblings.flatMap((m) => m.students.map((s) => s.id));
          studentIds = Array.from(new Set([...studentIds, ...extra]));
        }

        const token = await signMiniToken({
          userId: member.id,
          userType: "parent",
          roles: ["parent"],
          campusIds: [],
          studentIds,
        });

        return success({ token, needBind: false, userType: "parent" });
      }

      // ========== 3. 均未匹配 → 需要绑定 ==========
      return success({ needBind: true });
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[小程序登录] 失败:", msg);
    return error("LOGIN_ERROR", msg, 500);
  }
}
