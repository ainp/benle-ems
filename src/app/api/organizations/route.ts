import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error, serverError } from "@/lib/api-response";
import {
  listOrganizations,
  createOrganization,
  updateOrganization,
  softDeleteOrganization,
} from "@/services/organization.service";
import { createOrganizationSchema, updateOrganizationSchema } from "@/schemas/organization";

/**
 * /api/organizations — 加盟商管理（M2.3 + M3-A v2 行级裁剪）
 *
 * 权限：franchise:read / franchise:write
 *   - franchise:read 矩阵 = [super_admin, finance]
 *   - franchise:write 矩阵 = [super_admin]
 *   - scopeRole=hq_admin 经 getEffectiveRoles 投影成 super_admin 命中
 *   - scopeRole=hq_finance 经投影成 finance 命中（M3-A 修正）
 *
 * GET 列表的行级裁剪：service 层按 ctx.orgScopeAll | ctx.orgIds 过滤
 *   - HQ 角色 orgScopeAll=true 看全部
 *   - 一线 finance / campus_admin orgScopeAll=false 仅看自家所属 org
 *   Why M3-A v2: Codex stop-time review 指出 finance 拿到 franchise:read 后会跨主体看全部加盟商
 */

async function handleGet(_req: NextRequest, ctx: AuthContext) {
  try {
    const orgs = await listOrganizations({ orgScopeAll: ctx.orgScopeAll, orgIds: ctx.orgIds });
    return success(orgs);
  } catch (e) {
    return serverError(e, "查询加盟商列表失败");
  }
}

async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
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

async function handlePut(request: NextRequest, _ctx: AuthContext) {
  try {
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

async function handleDelete(request: NextRequest, _ctx: AuthContext) {
  try {
    const id = request.nextUrl.searchParams.get("id");
    if (!id) return error("VALIDATION_ERROR", "缺少 organization ID");
    await softDeleteOrganization(id);
    return success({ id });
  } catch (e) {
    return serverError(e, "删除加盟商失败");
  }
}

export const GET = withAuth(handleGet, { permission: "franchise:read" });
export const POST = withAuth(handlePost, { permission: "franchise:write" });
export const PUT = withAuth(handlePut, { permission: "franchise:write" });
export const DELETE = withAuth(handleDelete, { permission: "franchise:write" });
