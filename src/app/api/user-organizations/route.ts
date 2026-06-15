import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error, serverError } from "@/lib/api-response";
import {
  listUserOrganizations,
  createUserOrganization,
  updateUserOrganization,
  deleteUserOrganization,
} from "@/services/user-organization.service";
import { createUserOrganizationSchema, updateUserOrganizationSchema } from "@/schemas/user-organization";

/**
 * /api/user-organizations — 用户授权管理（M2.3c）
 *
 * 权限：franchise:write（M2.3d）
 *   - GET/POST/DELETE 均要求 franchise:write 权限
 *   - 投影命中：scopeRole=hq_admin → super_admin（命中 franchise:write 矩阵）
 *   - 读列表也要 write 权限：因为列表包含敏感 scopeRole 分配明细，read 阶段也只对 HQ 总部老大开放
 */

async function handleGet(request: NextRequest, _ctx: AuthContext) {
  try {
    const organizationId = request.nextUrl.searchParams.get("organizationId") ?? undefined;
    const rows = await listUserOrganizations({ organizationId });
    return success(rows);
  } catch (e) {
    return serverError(e, "查询失败");
  }
}

async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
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

async function handlePut(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = updateUserOrganizationSchema.safeParse(body);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      const code = first?.code === "unrecognized_keys" ? "FORBIDDEN_FIELD" : "VALIDATION_ERROR";
      return error(code, first?.message ?? "参数不合法");
    }
    const row = await updateUserOrganization(parsed.data.id, parsed.data.scopeRole);
    return success(row);
  } catch (e) {
    return serverError(e, "修改失败");
  }
}

async function handleDelete(request: NextRequest, _ctx: AuthContext) {
  try {
    const id = request.nextUrl.searchParams.get("id");
    if (!id) return error("VALIDATION_ERROR", "缺少授权 ID");
    await deleteUserOrganization(id);
    return success({ id });
  } catch (e) {
    return serverError(e, "撤销失败");
  }
}

export const GET = withAuth(handleGet, { permission: "franchise:write" });
export const POST = withAuth(handlePost, { permission: "franchise:write" });
export const PUT = withAuth(handlePut, { permission: "franchise:write" });
export const DELETE = withAuth(handleDelete, { permission: "franchise:write" });
