import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { updateHomeworkSchema } from "@/schemas/homework";
import { getHomeworkDetail, updateHomework, deleteHomework } from "@/services/homework.service";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/homeworks/[id] — 作业详情（含学生提交列表） */
async function handleGet(_request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const homework = await getHomeworkDetail(id, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    if (!homework) return error("NOT_FOUND", "作业不存在", 404);
    return success(homework);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询作业失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** PUT /api/homeworks/[id] — 编辑作业 */
async function handlePut(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    const parsed = updateHomeworkSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const homework = await updateHomework(id, parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(homework);
  } catch (e) {
    const message = e instanceof Error ? e.message : "更新作业失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** DELETE /api/homeworks/[id] — 软删除作业 */
async function handleDelete(_request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    await deleteHomework(id, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success({ deleted: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : "删除作业失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "classes:read" });
export const PUT = withAuth(handlePut, { permission: "classes:write" });
export const DELETE = withAuth(handleDelete, { permission: "classes:write" });
