import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { createClassSchema, classQuerySchema } from "@/schemas/class";
import { queryClasses, createClass, getAllClassesSimple } from "@/services/class.service";
import { success, paginated, error } from "@/lib/api-response";
import { getDataScope } from "@/lib/data-scope";

async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;

    // 简要模式（下拉框）
    if (sp.get("simple") === "true") {
      const rawYear = sp.get("seasonYear");
      const data = await getAllClassesSimple({
        campusId: sp.get("campusId") || undefined,
        courseId: sp.get("courseId") || undefined,
        season: sp.get("season") || undefined,
        seasonYear: rawYear ? parseInt(rawYear, 10) : undefined,
      });
      return success(data);
    }

    // teacher 角色强制过滤为自己任教的班级
    const scope = getDataScope(ctx);
    const teacherUserId = scope === "teacher" ? ctx.userId : undefined;

    const parsed = classQuerySchema.safeParse({
      campusId: sp.get("campusId") || undefined,
      courseId: sp.get("courseId") || undefined,
      status: sp.get("status") || undefined,
      keyword: sp.get("keyword") || undefined,
      page: sp.get("page"),
      pageSize: sp.get("pageSize"),
      teacherUserId,
    });

    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const result = await queryClasses(parsed.data);
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询班级失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createClassSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const cls = await createClass(parsed.data);
    return success(cls);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建班级失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "classes:read" });
export const POST = withAuth(handlePost, { permission: "classes:write" });
