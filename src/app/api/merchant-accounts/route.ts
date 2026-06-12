import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { createMerchantAccountSchema, updateMerchantAccountSchema } from "@/schemas/finance";
import {
  queryMerchantAccounts, createMerchantAccount, updateMerchantAccount, deleteMerchantAccount,
} from "@/services/merchant-account.service";

function zodDetail(e: { issues?: Array<{ path: (string | number)[]; message: string }> }): string {
  return e.issues?.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") ?? "参数验证失败";
}

/** GET /api/merchant-accounts?campusId= — 列出收款账户（显式 orgScope 过滤，防跨组织读） */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const campusId = request.nextUrl.searchParams.get("campusId") || undefined;
    return success(await queryMerchantAccounts({ orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll }, campusId));
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "查询失败", 500);
  }
}

/** POST /api/merchant-accounts — 新增收款账户 */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const parsed = createMerchantAccountSchema.safeParse(await request.json());
    if (!parsed.success) return error("VALIDATION_ERROR", zodDetail(parsed.error), 400);
    const acct = await createMerchantAccount(parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(acct);
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "创建失败", 500);
  }
}

/** PATCH /api/merchant-accounts?id= — 编辑/启停收款账户 */
async function handlePatch(request: NextRequest) {
  try {
    const id = request.nextUrl.searchParams.get("id");
    if (!id) return error("VALIDATION_ERROR", "缺少 id 参数", 400);
    const parsed = updateMerchantAccountSchema.safeParse(await request.json());
    if (!parsed.success) return error("VALIDATION_ERROR", zodDetail(parsed.error), 400);
    return success(await updateMerchantAccount(id, parsed.data));
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "更新失败", 500);
  }
}

/** DELETE /api/merchant-accounts?id= — 删除收款账户（有支付记录时禁删） */
async function handleDelete(request: NextRequest) {
  try {
    const id = request.nextUrl.searchParams.get("id");
    if (!id) return error("VALIDATION_ERROR", "缺少 id 参数", 400);
    return success(await deleteMerchantAccount(id));
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "删除失败", 500);
  }
}

export const GET = withAuth(handleGet, { permission: "settings:read" });
export const POST = withAuth(handlePost, { permission: "settings:write" });
export const PATCH = withAuth(handlePatch, { permission: "settings:write" });
export const DELETE = withAuth(handleDelete, { permission: "settings:write" });
