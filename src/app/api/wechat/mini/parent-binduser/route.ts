/**
 * 家长账号绑定 API
 * POST { code, mobile } → 通过手机号匹配 MemberUser → 绑定微信 → 签发JWT
 *
 * 设计要点（业务规则：手机号 + 微信号都允许多对多）：
 * - 同手机号可能对应多条 memberUser（一家长多孩子 / 员工兼家长 / 测试场景）
 * - 同微信 OpenId 可绑多条 memberUser
 *
 * 流程：
 *   1) 查同 mobile 名下所有 status=1 的 memberUser
 *   2) 若已有一条绑了相同 openid → 幂等返回（不重复 update）
 *   3) 否则选 wechatMiniOpenId 为空、createdAt 最早的那条做 update
 *      （没空槽就强写最早那条，反正 unique 已去除）
 *   4) JWT 的 studentIds 装入同 mobile 下所有 memberUser 名下学生的并集
 */

import { NextRequest } from "next/server";
import { code2Session } from "@/lib/wechat";
import { signMiniToken } from "@/lib/mini-auth";
import { prisma } from "@/lib/prisma";
import { runWithRlsBypass } from "@/lib/prisma-rls-context";
import { success, error } from "@/lib/api-response";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { code, mobile } = body;

    if (!code || !mobile) {
      return error("INVALID_PARAMS", "缺少必要参数");
    }

    const { openid, unionid } = await code2Session(code);

    // JWT 签发前无登录 org 上下文；MemberUser 关联 join 到 students（RLS 表）。
    // 必须 runWithRlsBypass，否则 M2.6 阶段6 deny 后 students 关联被过滤为空、
    // 绑定后看不到孩子（顶层 model 是 MemberUser，影子监控通道 C 看不到此漏报）。
    return await runWithRlsBypass(async () => {
      // 查同手机号下所有家长（按创建时间升序，方便选"最早一条"做绑定）
      const members = await prisma.memberUser.findMany({
        where: { mobile, status: 1 },
        orderBy: { createdAt: "asc" },
        include: {
          students: { where: { deletedAt: null }, select: { id: true } },
        },
      });

      if (members.length === 0) {
        return error("USER_NOT_FOUND", "未找到该手机号对应的家长账号，请联系学校确认");
      }

      // 1) 已有命中 openid 的 → 幂等
      let primary = members.find((m) => m.wechatMiniOpenId === openid);

      // 2) 未命中 → 选第一条空 OpenId 的，否则取最早一条强写
      if (!primary) {
        primary = members.find((m) => !m.wechatMiniOpenId) ?? members[0];
        await prisma.memberUser.update({
          where: { id: primary.id },
          data: {
            wechatMiniOpenId: openid,
            ...(unionid ? { wechatUnionId: unionid } : {}),
          },
        });
      }

      // 3) studentIds 取同 mobile 所有 memberUser 名下学生的并集（去重）
      const studentIds = Array.from(
        new Set(members.flatMap((m) => m.students.map((s) => s.id))),
      );

      const token = await signMiniToken({
        userId: primary.id,
        userType: "parent",
        roles: ["parent"],
        campusIds: [],
        studentIds,
      });

      return success({ token, userType: "parent" });
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[家长绑定] 失败:", msg);
    return error("BIND_ERROR", msg, 500);
  }
}
