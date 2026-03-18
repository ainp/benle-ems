import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { updateClassSchema } from "@/schemas/class";
import { getClassById, updateClass, deleteClass } from "@/services/class.service";
import { success, error, notFound } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

async function handleGet(_request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const cls = await getClassById(id);
    if (!cls) return notFound("班级不存在");
    return success(cls);
  } catch (e) {
    return error("INTERNAL_ERROR", "获取班级详情失败", 500);
  }
}

async function handlePut(request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    const parsed = updateClassSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const cls = await updateClass(id, parsed.data);
    return success(cls);
  } catch (e) {
    const message = e instanceof Error ? e.message : "更新班级失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

async function handleDelete(_request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    await deleteClass(id);
    return success({ deleted: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : "删除班级失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "classes:read" });
export const PUT = withAuth(handlePut, { permission: "classes:write" });
export const DELETE = withAuth(handleDelete, { permission: "classes:write" });
