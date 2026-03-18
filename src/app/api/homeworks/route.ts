import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { createHomeworkSchema } from "@/schemas/class";
import { createHomework, queryHomeworks } from "@/services/schedule.service";
import { success, paginated, error } from "@/lib/api-response";

async function handleGet(request: NextRequest, _ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const classId = sp.get("classId");
    if (!classId) return error("VALIDATION_ERROR", "请指定班级 ID");

    const page = Number(sp.get("page") || 1);
    const pageSize = Number(sp.get("pageSize") || 20);
    const result = await queryHomeworks(classId, page, pageSize);
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询作业失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createHomeworkSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const homework = await createHomework(parsed.data);
    return success(homework);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建作业失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "classes:read" });
export const POST = withAuth(handlePost, { permission: "classes:write" });
