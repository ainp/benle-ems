import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { completeRemedial, cancelRemedial, updateRemedial } from "@/services/remedial.service";
import { updateRemedialSchema } from "@/schemas/class";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/** PUT /api/remedials/[id] — 更新补课（编辑/完成/取消） */
async function handlePut(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    const orgScope = { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll };

    if (body._action === "complete") {
      const result = await completeRemedial(id, orgScope);
      return success(result);
    }
    if (body._action === "cancel") {
      const result = await cancelRemedial(id, orgScope);
      return success(result);
    }
    if (body._action === "update") {
      const parsed = updateRemedialSchema.safeParse(body);
      if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
      const result = await updateRemedial(id, parsed.data, orgScope);
      return success(result);
    }

    return error("VALIDATION_ERROR", "不支持的操作");
  } catch (e) {
    const message = e instanceof Error ? e.message : "操作失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const PUT = withAuth(handlePut, { permission: "classes:write" });
