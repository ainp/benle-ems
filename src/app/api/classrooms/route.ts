import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { createClassroomSchema } from "@/schemas/class";
import { queryClassrooms, createClassroom } from "@/services/classroom.service";
import { success, error, forbidden } from "@/lib/api-response";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";

async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const campusId = resolveCampusFilter(ctx, request.nextUrl.searchParams.get("campusId"));
    const data = await queryClassrooms({ orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll }, campusId);
    return success(data);
  } catch (e) {
    if (e instanceof CampusForbiddenError) return forbidden(e.message);
    const message = e instanceof Error ? e.message : "查询教室失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createClassroomSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const classroom = await createClassroom(parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(classroom);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建教室失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "classes:read" });
export const POST = withAuth(handlePost, { permission: "classes:write" });
