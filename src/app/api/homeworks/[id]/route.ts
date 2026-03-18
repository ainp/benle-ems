import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { submitHomework } from "@/services/schedule.service";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/homeworks/[id] — 学生提交作业 */
async function handlePost(request: NextRequest, _ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    const body = await request.json();
    if (!body.studentId || !body.content) {
      return error("VALIDATION_ERROR", "请提供学生 ID 和内容");
    }
    const result = await submitHomework(id, body.studentId, body.content);
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "提交作业失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "classes:write" });
