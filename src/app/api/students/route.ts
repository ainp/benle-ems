import { NextRequest } from "next/server";
import { studentFormSchema, studentQuerySchema } from "@/schemas/student";
import { createStudent, queryStudents } from "@/services/student.service";
import { success, paginated, error, forbidden } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { hasPermission } from "@/lib/permissions";
import { getDataScope } from "@/lib/data-scope";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";
import { assertCampusOrgAccess } from "@/lib/org-scope";

/** GET /api/students — 查询学生列表 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const simple = sp.get("simple") === "true";

    // simple 模式：用于班级添加学生 Dialog
    // seasonal 班级传 season+seasonYear → 严格按 OrderItemPeriod 过滤；rolling 班级仅传 courseId
    if (simple) {
      const { queryStudentsSimple } = await import("@/services/student.service");
      const seasonYearStr = sp.get("seasonYear");
      const seasonYear = seasonYearStr ? Number(seasonYearStr) : undefined;
      const deductStr = sp.get("deduct");
      const deduct = deductStr ? Number(deductStr) : undefined;
      const data = await queryStudentsSimple({
        campusId: sp.get("campusId") || undefined,
        keyword: sp.get("keyword") || undefined,
        courseId: sp.get("courseId") || undefined,
        season: sp.get("season") || undefined,
        seasonYear: Number.isFinite(seasonYear) ? seasonYear : undefined,
        deduct: Number.isFinite(deduct) ? deduct : undefined,
        // 现行体系班级（双账户）：按 categoryId + accountType 聚合账户余额
        categoryId: sp.get("categoryId") || undefined,
        accountType: sp.get("accountType") || undefined,
      }, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
      return success(data);
    }

    // 非 simple 模式需要 students:read 权限
    if (!hasPermission(ctx.roles, "students:read")) {
      return error("FORBIDDEN", "无权限: students:read", 403);
    }

    // 数据权限过滤：
    // - super_admin: 无过滤
    // - campus_admin/receptionist/finance: campusId 过滤
    // - sales: lead.salesUserId = 当前用户（只看自己名下学生）
    // - teacher: 只看自己任教班级中的学生（classHours 关联）
    const scope = getDataScope(ctx);
    const salesUserId = scope === "sales" ? ctx.userId : undefined;
    const teacherUserId = scope === "teacher" ? ctx.userId : undefined;

    const campusId = resolveCampusFilter(ctx, sp.get("campusId"));

    const parsed = studentQuerySchema.safeParse({
      campusId,
      page: sp.get("page"),
      pageSize: sp.get("pageSize"),
      keyword: sp.get("keyword") || undefined,
      salesUserId,
      teacherUserId,
    });

    if (!parsed.success) {
      return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    }

    const result = await queryStudents(parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    if (e instanceof CampusForbiddenError) return forbidden(e.message);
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

    // P0 写入防御：校验 input.campusId 在 ctx 可见 org 范围
    if (parsed.data.campusId) {
      try {
        await assertCampusOrgAccess({ orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll }, parsed.data.campusId);
      } catch (e) {
        return forbidden(e instanceof Error ? e.message : "无权操作该校区");
      }
    }

    // 始终创建线索；sales 自动关联自己，其他角色可指定课程顾问
    const isSales = ctx.roles.includes("sales");
    const salesUserId = isSales ? ctx.userId : (body.salesUserId || undefined);
    const student = await createStudent(parsed.data, { salesUserId, createdById: ctx.userId });
    return success(student);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建学生失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

// simple 模式仅需登录，完整查询在 handler 内部检查 students:read 权限
export const GET = withAuth(handleGet);
export const POST = withAuth(handlePost, { permission: "students:write" });
