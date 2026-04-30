import { NextRequest } from "next/server";
import { updateLeadSchema } from "@/schemas/lead";
import { getLeadById, updateLead, deleteLead } from "@/services/lead.service";
import { success, error, notFound } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/leads/[id] — 线索详情 */
async function handleGet(_request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const lead = await getLeadById(id);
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
    const body = await request.json();
    const parsed = updateLeadSchema.safeParse(body);

    if (!parsed.success) {
      return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    }

    // sales 角色只能编辑自己名下的线索
    if (ctx.roles.includes("sales") && !ctx.isSuperAdmin) {
      const existing = await getLeadById(id);
      if (existing && existing.salesUserId !== ctx.userId) {
        return error("FORBIDDEN", "无权编辑他人线索", 403);
      }
    }

    const lead = await updateLead(id, parsed.data);
    return success(lead);
  } catch (e) {
    const message = e instanceof Error ? e.message : "更新线索失败";
    if (message === "线索不存在") return notFound(message);
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** DELETE /api/leads/[id] — 删除线索（软删除） */
async function handleDelete(_request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    await deleteLead(id);
    return success({ deleted: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : "删除线索失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "marketing:read" });
export const PUT = withAuth(handlePut, { permission: "marketing:write" });
export const DELETE = withAuth(handleDelete, { permission: "marketing:write" });
