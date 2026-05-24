import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { enrollStudentsSchema } from "@/schemas/class";
import { getClassStudents, enrollStudents } from "@/services/class.service";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

async function handleGet(_request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const students = await getClassStudents(id, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(students);
  } catch (e) {
    return error("INTERNAL_ERROR", "获取班级学生列表失败", 500);
  }
}

async function handlePost(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    const parsed = enrollStudentsSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const result = await enrollStudents(id, parsed.data.studentIds, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "添加学生失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "classes:read" });
export const POST = withAuth(handlePost, { permission: "classes:write" });
