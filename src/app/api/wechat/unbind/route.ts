/**
 * 解绑微信 API
 * POST: 解绑当前用户或指定用户的微信
 */

import { NextRequest } from "next/server";
import { withAuth } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { unbindWechat } from "@/services/wechat-bind.service";
import { hasPermission } from "@/lib/permissions";

export const POST = withAuth(async (request: NextRequest, ctx) => {
  const body = await request.json().catch(() => ({}));

  // 有用户管理权限可解绑他人，普通用户只能解绑自己
  const canManageUsers = hasPermission(ctx.roles, "settings:write");
  const targetUserId = canManageUsers && body.userId ? body.userId : ctx.userId;

  try {
    await unbindWechat(targetUserId);
    return success({ message: "解绑成功" });
  } catch (err) {
    console.error("[解绑微信] 失败:", err);
    return error("UNBIND_ERROR", "解绑失败");
  }
});
