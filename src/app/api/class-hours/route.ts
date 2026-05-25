import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { classHourQuerySchema } from "@/schemas/class-hour";
import { queryClassHours } from "@/services/class-hour.service";
import { paginated, error } from "@/lib/api-response";
import { getDataScope } from "@/lib/data-scope";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";

/** GET /api/class-hours — 查询课时余额列表 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;

    // 数据权限过滤：
    // - super_admin: 无过滤
    // - campus_admin/finance/receptionist: 多校区按前端选的（在授权列表内），越权 → 403
    // - sales: 只看自己名下学生的课时（行级过滤）
    // - teacher: 只看自己任教班级学生的课时（行级过滤，不依赖 campusId）
    const scope = getDataScope(ctx);
    let campusId: string | undefined;
    try {
      campusId = resolveCampusFilter(ctx, sp.get("campusId"));
    } catch (e) {
      if (e instanceof CampusForbiddenError) return error("FORBIDDEN", e.message, 403);
      throw e;
    }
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

    const result = await queryClassHours(parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询课时失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "class-hours:read" });
