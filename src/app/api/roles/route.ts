import { NextRequest } from "next/server";
import { queryRoles, updateRoleName } from "@/services/settings.service";
import { success, error } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";
import { withAuth, type AuthContext } from "@/lib/with-auth";

/**
 * GET /api/roles — 列出所有角色
 * 不缓存：管理员编辑角色名后需立即对所有用户可见
 */
async function handleGet(_request: NextRequest, _ctx: AuthContext) {
  try {
    const roles = await queryRoles();
    return success(roles);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** PUT /api/roles — body: { id, name } 仅 super_admin 可改 name */
async function handlePut(request: NextRequest, ctx: AuthContext) {
  if (!isSuperAdmin(ctx.roles)) {
    return error("FORBIDDEN", "仅超级管理员可编辑角色名称", 403);
  }
  try {
    const body = await request.json();
    if (!body.id) return error("VALIDATION_ERROR", "缺少角色 ID");
    if (typeof body.name !== "string") return error("VALIDATION_ERROR", "name 必填");
    const role = await updateRoleName(body.id, body.name);
    return success(role);
  } catch (e) {
    const message = e instanceof Error ? e.message : "更新失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "settings:read" });
export const PUT = withAuth(handlePut, { permission: "settings:write" });
