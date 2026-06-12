import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { isPrivilegedForRowFilter } from "@/lib/permissions";
import { createHomeworkSchemaV2 } from "@/schemas/homework";
import { createHomework, queryHomeworks, assertTeacherOwnsClass } from "@/services/homework.service";
import { success, paginated, error, forbidden } from "@/lib/api-response";

/** GET /api/homeworks?classId&status&page&pageSize — 查询班级作业列表 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const classId = sp.get("classId");
    if (!classId) return error("VALIDATION_ERROR", "请指定班级 ID");

    const page = Number(sp.get("page") || 1);
    const pageSize = Number(sp.get("pageSize") || 20);
    const status = sp.get("status") !== null ? Number(sp.get("status")) : undefined;

    // 非特权角色须为本班教师（与 mini 端一致，防同 org 跨班枚举作业列表）。
    if (!isPrivilegedForRowFilter(ctx.roles)) {
      try { await assertTeacherOwnsClass(classId, ctx.userId); }
      catch { return forbidden("非本班教师，无权查看该班作业"); }
    }

    const result = await queryHomeworks(classId, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll }, page, pageSize, status);
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询作业失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** POST /api/homeworks — 创建作业 */
async function handlePost(request: NextRequest, ctx: AuthContext) {
  try {
    const body = await request.json();
    const parsed = createHomeworkSchemaV2.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const homework = await createHomework({ ...parsed.data, creatorId: ctx.userId }, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(homework);
  } catch (e) {
    const message = e instanceof Error ? e.message : "创建作业失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "classes:read" });
export const POST = withAuth(handlePost, { permission: "classes:write" });
