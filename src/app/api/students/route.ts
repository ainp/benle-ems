import { NextRequest } from "next/server";
import { createStudentSchema, studentQuerySchema } from "@/schemas/student";
import { createStudent, queryStudents } from "@/services/student.service";
import { success, paginated, error } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { getDataScope } from "@/lib/data-scope";

/** GET /api/students — 查询学生列表 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;

    // sales 角色强制过滤为自己名下的学生
    const scope = getDataScope(ctx);
    const salesUserId = scope === "sales" ? ctx.userId : undefined;

    const parsed = studentQuerySchema.safeParse({
      campusId: sp.get("campusId"),
      page: sp.get("page"),
      pageSize: sp.get("pageSize"),
      keyword: sp.get("keyword") || undefined,
      salesUserId,
    });

    if (!parsed.success) {
      return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    }

    const result = await queryStudents(parsed.data);
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询学生失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** POST /api/students — 创建学生 */
async function handlePost(request: NextRequest, _ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createStudentSchema.safeParse(body);

    if (!parsed.success) {
      return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    }

    const student = await createStudent(parsed.data);
    return success(student);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建学生失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "students:read" });
export const POST = withAuth(handlePost, { permission: "students:write" });
