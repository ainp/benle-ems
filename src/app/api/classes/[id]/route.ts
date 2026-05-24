import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { updateClassSchema } from "@/schemas/class";
import { getClassById, updateClass, deleteClass } from "@/services/class.service";
import { success, error, notFound, serverError } from "@/lib/api-response";
import { getDataScope } from "@/lib/data-scope";

type RouteParams = { params: Promise<{ id: string }> };

async function handleGet(_request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const cls = await getClassById(id, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    if (!cls) return notFound("班级不存在");
    return success(cls);
  } catch (e) {
    return serverError(e, "获取班级详情失败");
  }
}

async function handlePut(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    const parsed = updateClassSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const cls = await updateClass(id, parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(cls);
  } catch (e) {
    return serverError(e, "更新班级失败");
  }
}

async function handleDelete(_request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    // 教师视角（getDataScope=teacher）只能删自己创建的班级
    const isTeacherOnly = getDataScope(ctx) === "teacher";
    await deleteClass(id, {
      isTeacherOnly,
      userId: ctx.userId,
      orgScope: { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll },
    });
    return success({ deleted: true });
  } catch (e) {
    return serverError(e, "删除班级失败");
  }
}

export const GET = withAuth(handleGet, { permission: "classes:read" });
export const PUT = withAuth(handlePut, { permission: "classes:write" });
export const DELETE = withAuth(handleDelete, { permission: "classes:write" });
