import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { createClassSchema, classQuerySchema } from "@/schemas/class";
import { queryClasses, createClass, getAllClassesSimple } from "@/services/class.service";
import { success, paginated, error, serverError } from "@/lib/api-response";
import { hasPermission } from "@/lib/permissions";
import { getDataScope } from "@/lib/data-scope";

async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;

    // simple 模式仅需登录（给 sales 等无 classes:read 的角色用作下拉数据源）
    if (sp.get("simple") === "true") {
      const rawYear = sp.get("seasonYear");
      const data = await getAllClassesSimple(
        {
          campusId: sp.get("campusId") || undefined,
          courseId: sp.get("courseId") || undefined,
          season: sp.get("season") || undefined,
          seasonYear: rawYear ? parseInt(rawYear, 10) : undefined,
        },
        { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll },
      );
      return success(data);
    }

    if (!hasPermission(ctx.roles, "classes:read")) {
      return error("FORBIDDEN", "无权限: classes:read", 403);
    }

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

    const result = await queryClasses(parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    return serverError(e, "查询班级失败");
  }
}

async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createClassSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const cls = await createClass(parsed.data, {
      createdBy: ctx.userId,
      orgScope: { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll },
    });
    return success(cls);
  } catch (e) {
    return serverError(e, "创建班级失败");
  }
}

export const GET = withAuth(handleGet);
export const POST = withAuth(handlePost, { permission: "classes:write" });
