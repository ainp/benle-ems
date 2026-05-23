import { NextRequest } from "next/server";
import { updateLeadSchema } from "@/schemas/lead";
import { getLeadById, updateLead, deleteLead } from "@/services/lead.service";
import { success, error, notFound } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { assertSalesOwnsLead } from "@/lib/lead-access";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/leads/[id] — 线索详情 */
async function handleGet(_request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const denied = await assertSalesOwnsLead(ctx, id);
    if (denied) return denied;
    const lead = await getLeadById(id, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    if (!lead) return notFound("线索不存在");
    return success(lead);
  } catch (e) {
    const message = e instanceof Error ? e.message : "获取线索详情失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** PUT /api/leads/[id] — 更新线索 */
async function handlePut(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const denied = await assertSalesOwnsLead(ctx, id);
    if (denied) return denied;

    const body = await request.json();
    // P0-4 防止 sales 把 lead 转给他人：销售角色不允许改 salesUserId
    if (ctx.roles.includes("sales") && !ctx.isSuperAdmin) {
      delete body.salesUserId;
    }
    const parsed = updateLeadSchema.safeParse(body);
    if (!parsed.success) {
      return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    }

    const lead = await updateLead(id, parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(lead);
  } catch (e) {
    const message = e instanceof Error ? e.message : "更新线索失败";
    if (message === "线索不存在") return notFound(message);
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** DELETE /api/leads/[id] — 删除线索（软删除） */
async function handleDelete(_request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const denied = await assertSalesOwnsLead(ctx, id);
    if (denied) return denied;
    await deleteLead(id, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success({ deleted: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : "删除线索失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "marketing:read" });
export const PUT = withAuth(handlePut, { permission: "marketing:write" });
export const DELETE = withAuth(handleDelete, { permission: "marketing:write" });
