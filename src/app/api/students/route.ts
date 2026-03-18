import { NextRequest } from "next/server";
import { studentFormSchema, studentQuerySchema } from "@/schemas/student";
import { createStudent, queryStudents } from "@/services/student.service";
import { success, paginated, error } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { getDataScope } from "@/lib/data-scope";

/** GET /api/students — 查询学生列表 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;

    // 数据权限过滤：
    // - super_admin: 无过滤
    // - campus_admin/receptionist/finance: campusId 过滤
    // - sales: lead.salesUserId = 当前用户（只看自己名下学生）
    // - teacher: 只看自己任教班级中的学生（classHours 关联）
    const scope = getDataScope(ctx);
    const salesUserId = scope === "sales" ? ctx.userId : undefined;
    const teacherUserId = scope === "teacher" ? ctx.userId : undefined;

    const parsed = studentQuerySchema.safeParse({
      campusId: sp.get("campusId"),
      page: sp.get("page"),
      pageSize: sp.get("pageSize"),
      keyword: sp.get("keyword") || undefined,
      salesUserId,
      teacherUserId,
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
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = studentFormSchema.safeParse(body);

    if (!parsed.success) {
      return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    }

    // sales 角色创建学生时，自动创建对应线索（否则学生在线索管理中不可见）
    const isSales = ctx.roles.includes("sales");
    const student = await createStudent(parsed.data, isSales ? ctx.userId : undefined);
    return success(student);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建学生失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "students:read" });
export const POST = withAuth(handlePost, { permission: "students:write" });
