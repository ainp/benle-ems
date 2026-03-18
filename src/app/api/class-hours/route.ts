import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { classHourQuerySchema } from "@/schemas/class-hour";
import { queryClassHours } from "@/services/class-hour.service";
import { paginated, error } from "@/lib/api-response";
import { getDataScope } from "@/lib/data-scope";

/** GET /api/class-hours — 查询课时余额列表 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;

    // 数据权限过滤：
    // - super_admin: 无过滤
    // - campus_admin/finance/receptionist: 强制 campusId
    // - sales: 只看自己名下学生的课时
    // - teacher: 只看自己任教班级学生的课时
    const scope = getDataScope(ctx);
    const campusId = scope === "campus"
      ? ctx.campusIds[0]
      : (sp.get("campusId") || undefined);
    const salesUserId = scope === "sales" ? ctx.userId : undefined;
    const teacherUserId = scope === "teacher" ? ctx.userId : undefined;

    const parsed = classHourQuerySchema.safeParse({
      campusId,
      studentId: sp.get("studentId") || undefined,
      courseId: sp.get("courseId") || undefined,
      deprecated: sp.get("deprecated") || undefined,
      page: sp.get("page"),
      pageSize: sp.get("pageSize"),
      salesUserId,
      teacherUserId,
    });

    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const result = await queryClassHours(parsed.data);
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询课时失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "class-hours:read" });
