import { NextRequest } from "next/server";
import { createCourseSchema, courseQuerySchema } from "@/schemas/course";
import { queryCourses, createCourse, getAllCoursesSimple } from "@/services/course.service";
import { success, successDict, paginated, error } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";

/** GET /api/courses — 查询课程列表 */
async function handleGet(request: NextRequest, _ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;

    // 简要模式（下拉框）
    if (sp.get("simple") === "true") {
      const data = await getAllCoursesSimple();
      return successDict(data);
    }

    const parsed = courseQuerySchema.safeParse({
      categoryId: sp.get("categoryId") || undefined,
      keyword: sp.get("keyword") || undefined,
      page: sp.get("page") || undefined,
      pageSize: sp.get("pageSize") || undefined,
    });

    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const result = await queryCourses(parsed.data);
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询课程失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** POST /api/courses — 创建课程 */
async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createCourseSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const course = await createCourse(parsed.data);
    return success(course);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建课程失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "products:read" });
export const POST = withAuth(handlePost, { permission: "products:write" });
