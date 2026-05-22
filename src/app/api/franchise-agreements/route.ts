import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error, serverError } from "@/lib/api-response";
import {
  listFranchiseAgreements,
  createFranchiseAgreement,
  updateFranchiseAgreement,
} from "@/services/franchise-agreement.service";
import {
  createFranchiseAgreementSchema,
  updateFranchiseAgreementSchema,
} from "@/schemas/franchise-agreement";

/**
 * /api/franchise-agreements — 加盟协议 CRUD（M2.4）
 *
 * 权限：franchise:write（仅 super_admin / hq_admin 投影命中）
 */

async function handleGet(request: NextRequest, _ctx: AuthContext) {
  try {
    const organizationId = request.nextUrl.searchParams.get("organizationId") ?? undefined;
    const rows = await listFranchiseAgreements({ organizationId });
    return success(rows);
  } catch (e) {
    return serverError(e, "查询加盟协议失败");
  }
}

async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createFranchiseAgreementSchema.safeParse(body);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      const code = first?.code === "unrecognized_keys" ? "FORBIDDEN_FIELD" : "VALIDATION_ERROR";
      return error(code, first?.message ?? "加盟协议参数不合法");
    }
    const row = await createFranchiseAgreement(parsed.data);
    return success(row);
  } catch (e) {
    return serverError(e, "创建加盟协议失败");
  }
}

async function handlePut(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = updateFranchiseAgreementSchema.safeParse(body);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      const code = first?.code === "unrecognized_keys" ? "FORBIDDEN_FIELD" : "VALIDATION_ERROR";
      return error(code, first?.message ?? "加盟协议参数不合法");
    }
    const row = await updateFranchiseAgreement(parsed.data);
    return success(row);
  } catch (e) {
    return serverError(e, "更新加盟协议失败");
  }
}

export const GET = withAuth(handleGet, { permission: "franchise:write" });
export const POST = withAuth(handlePost, { permission: "franchise:write" });
export const PUT = withAuth(handlePut, { permission: "franchise:write" });
