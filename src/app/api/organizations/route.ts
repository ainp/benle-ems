import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error, forbidden, serverError } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";
import {
  listOrganizations,
  createOrganization,
  updateOrganization,
  softDeleteOrganization,
} from "@/services/organization.service";
import { createOrganizationSchema, updateOrganizationSchema } from "@/schemas/organization";

/**
 * /api/organizations — 加盟商管理（M2.3）
 *
 * 权限：仅 super_admin / hq_admin（hq_admin scopeRole 由 ctx.scopeRoles 派生，
 *   M2.3d RBAC 落地后改用 permission 字段）。当前阶段沿用 isSuperAdmin 守卫，与 backfill 同档。
 */

function isHqAdminOrSuper(ctx: AuthContext): boolean {
  if (isSuperAdmin(ctx.roles)) return true;
  return ctx.scopeRoles?.includes("hq_admin") ?? false;
}

async function handleGet(_req: NextRequest, ctx: AuthContext) {
  try {
    if (!isHqAdminOrSuper(ctx)) return forbidden("仅 super_admin / hq_admin 可查看加盟商");
    const orgs = await listOrganizations();
    return success(orgs);
  } catch (e) {
    return serverError(e, "查询加盟商列表失败");
  }
}

async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    if (!isHqAdminOrSuper(ctx)) return forbidden("仅 super_admin / hq_admin 可创建加盟商");
    const body = await request.json();
    const parsed = createOrganizationSchema.safeParse(body);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      const code = first?.code === "unrecognized_keys" ? "FORBIDDEN_FIELD" : "VALIDATION_ERROR";
      return error(code, first?.message ?? "加盟商参数不合法");
    }
    const org = await createOrganization(parsed.data);
    return success(org);
  } catch (e) {
    return serverError(e, "创建加盟商失败");
  }
}

async function handlePut(request: NextRequest, ctx: AuthContext) {
  try {
    if (!isHqAdminOrSuper(ctx)) return forbidden("仅 super_admin / hq_admin 可修改加盟商");
    const body = await request.json();
    const parsed = updateOrganizationSchema.safeParse(body);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      const code = first?.code === "unrecognized_keys" ? "FORBIDDEN_FIELD" : "VALIDATION_ERROR";
      return error(code, first?.message ?? "加盟商参数不合法");
    }
    const org = await updateOrganization(parsed.data);
    return success(org);
  } catch (e) {
    return serverError(e, "更新加盟商失败");
  }
}

async function handleDelete(request: NextRequest, ctx: AuthContext) {
  try {
    if (!isHqAdminOrSuper(ctx)) return forbidden("仅 super_admin / hq_admin 可删除加盟商");
    const id = request.nextUrl.searchParams.get("id");
    if (!id) return error("VALIDATION_ERROR", "缺少 organization ID");
    await softDeleteOrganization(id);
    return success({ id });
  } catch (e) {
    return serverError(e, "删除加盟商失败");
  }
}

export const GET = withAuth(handleGet);
export const POST = withAuth(handlePost);
export const PUT = withAuth(handlePut);
export const DELETE = withAuth(handleDelete);
