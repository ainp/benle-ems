import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { updateClassroomSchema } from "@/schemas/class";
import { updateClassroom, deleteClassroom } from "@/services/classroom.service";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

async function handlePut(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    const parsed = updateClassroomSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const classroom = await updateClassroom(id, parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(classroom);
  } catch (e) {
    const message = e instanceof Error ? e.message : "更新教室失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

async function handleDelete(_request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    await deleteClassroom(id, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success({ deleted: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : "删除教室失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const PUT = withAuth(handlePut, { permission: "classes:write" });
export const DELETE = withAuth(handleDelete, { permission: "classes:write" });
