/**
 * 查询微信绑定状态 API
 * GET: 查询当前用户或指定用户的微信绑定状态
 */

import { NextRequest } from "next/server";
import { withAuth } from "@/lib/with-auth";
import { success } from "@/lib/api-response";
import { getBindStatus } from "@/services/wechat-bind.service";
import { hasPermission } from "@/lib/permissions";

export const GET = withAuth(async (request: NextRequest, ctx) => {
  const { searchParams } = request.nextUrl;
  // 有用户管理权限（超管/校区管理员）可查他人，普通用户只查自己
  const canManageUsers = hasPermission(ctx.roles, "settings:write");
  const targetUserId = canManageUsers && searchParams.get("userId")
    ? searchParams.get("userId")!
    : ctx.userId;

  const status = await getBindStatus(targetUserId);
  return success(status);
});
