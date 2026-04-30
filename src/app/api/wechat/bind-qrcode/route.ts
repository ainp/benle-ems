/**
 * 生成微信绑定二维码 API
 * POST: 为当前用户或指定用户生成带参二维码
 */

import { NextRequest } from "next/server";
import { withAuth } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { generateBindQrCode } from "@/services/wechat-bind.service";
import { hasPermission } from "@/lib/permissions";

export const POST = withAuth(async (request: NextRequest, ctx) => {
  // 有用户管理权限（超管/校区管理员）可为他人生成，普通用户只能为自己生成
  const body = await request.json().catch(() => ({}));
  const canManageUsers = hasPermission(ctx.roles, "settings:write");
  const targetUserId = canManageUsers && body.userId ? body.userId : ctx.userId;

  try {
    const result = await generateBindQrCode(targetUserId);
    return success(result);
  } catch (err) {
    console.error("[绑定二维码] 生成失败:", err);
    return error("WECHAT_ERROR", "生成二维码失败，请检查微信服务号配置");
  }
});
