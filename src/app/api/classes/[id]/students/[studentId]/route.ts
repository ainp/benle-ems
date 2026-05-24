import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { unenrollStudent } from "@/services/class.service";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string; studentId: string }> };

async function handleDelete(_request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id, studentId } = await params;
    await unenrollStudent(id, studentId, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success({ deleted: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : "移除学生失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const DELETE = withAuth(handleDelete, { permission: "classes:write" });
