/**
 * GET /api/wechat/mini/me/workbench
 * 返回当前用户的工作台上下文（tab 文案、徽章、首屏类型、孩子列表等）
 *
 * 前端在 app.onLaunch / app.onShow 时调用，
 * 根据返回值用 Taro.setTabBarItem 改第一个 tab 文案 + setTabBarBadge 设角标。
 */

import { NextRequest } from "next/server";
import { withMiniAuth, type MiniAuthContext } from "@/lib/mini-auth";
import { success, error } from "@/lib/api-response";
import { resolveWorkbenchContext } from "@/services/mini-workbench.service";

async function handleGet(_request: NextRequest, ctx: MiniAuthContext) {
  try {
    const result = await resolveWorkbenchContext({
      userId: ctx.userId,
      userType: ctx.userType,
      roles: ctx.roles,
      campusIds: ctx.campusIds,
      studentIds: ctx.studentIds,
    });
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    console.error("[/me/workbench] 失败:", e);
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withMiniAuth(handleGet);
