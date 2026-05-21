import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error, forbidden, serverError } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";
import {
  listUserOrganizations,
  createUserOrganization,
  deleteUserOrganization,
} from "@/services/user-organization.service";
import { createUserOrganizationSchema } from "@/schemas/user-organization";

/**
 * /api/user-organizations — 用户授权管理（M2.3c）
 *
 * 权限：仅 super_admin / hq_admin（与 /api/organizations 同档）
 */

function isHqAdminOrSuper(ctx: AuthContext): boolean {
  if (isSuperAdmin(ctx.roles)) return true;
  return ctx.scopeRoles?.includes("hq_admin") ?? false;
}

async function handleGet(_req: NextRequest, ctx: AuthContext) {
  try {
    if (!isHqAdminOrSuper(ctx)) return forbidden("仅 super_admin / hq_admin 可查看");
    const rows = await listUserOrganizations();
    return success(rows);
  } catch (e) {
    return serverError(e, "查询失败");
  }
}

async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    if (!isHqAdminOrSuper(ctx)) return forbidden("仅 super_admin / hq_admin 可授权");
    const body = await request.json();
    const parsed = createUserOrganizationSchema.safeParse(body);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      const code = first?.code === "unrecognized_keys" ? "FORBIDDEN_FIELD" : "VALIDATION_ERROR";
      return error(code, first?.message ?? "授权参数不合法");
    }
    const row = await createUserOrganization(parsed.data);
    return success(row);
  } catch (e) {
    return serverError(e, "授权失败");
  }
}

async function handleDelete(request: NextRequest, ctx: AuthContext) {
  try {
    if (!isHqAdminOrSuper(ctx)) return forbidden("仅 super_admin / hq_admin 可撤销授权");
    const id = request.nextUrl.searchParams.get("id");
    if (!id) return error("VALIDATION_ERROR", "缺少授权 ID");
    await deleteUserOrganization(id);
    return success({ id });
  } catch (e) {
    return serverError(e, "撤销失败");
  }
}

export const GET = withAuth(handleGet);
export const POST = withAuth(handlePost);
export const DELETE = withAuth(handleDelete);
