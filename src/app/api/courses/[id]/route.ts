import { NextRequest } from "next/server";
import { updateCourseSchema } from "@/schemas/course";
import { getCourseById, updateCourse, deleteCourse } from "@/services/course.service";
import { success, error, notFound } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";

type RouteParams = { params: Promise<{ id: string }> };

async function handleGet(_request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const course = await getCourseById(id);
    if (!course) return notFound("课程不存在");
    return success(course);
  } catch (e) {
    return error("INTERNAL_ERROR", "获取课程详情失败", 500);
  }
}

async function handlePut(request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    const parsed = updateCourseSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const course = await updateCourse(id, parsed.data);
    return success(course);
  } catch (e) {
    const message = e instanceof Error ? e.message : "更新课程失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

async function handleDelete(_request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    await deleteCourse(id);
    return success({ deleted: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : "删除课程失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "products:read" });
export const PUT = withAuth(handlePut, { permission: "products:write" });
export const DELETE = withAuth(handleDelete, { permission: "products:write" });
