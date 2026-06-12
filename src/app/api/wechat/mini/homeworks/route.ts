import { NextRequest } from "next/server";
import { withMiniAuth, assertParentOwnsStudent, type MiniAuthContext } from "@/lib/mini-auth";
import { getMiniOrgScope } from "@/lib/mini-org-scope";
import { isPrivilegedForRowFilter } from "@/lib/permissions";
import { queryHomeworks, getStudentHomeworks, assertTeacherOwnsClass } from "@/services/homework.service";
import { paginated, error, forbidden } from "@/lib/api-response";

/**
 * GET /api/wechat/mini/homeworks
 * 老师：?classId=xxx → 班级作业列表
 * 家长：?studentId=xxx → 学生作业列表
 */
async function handleGet(request: NextRequest, ctx: MiniAuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const classId = sp.get("classId");
    const studentId = sp.get("studentId");
    const page = Number(sp.get("page") || 1);
    const pageSize = Number(sp.get("pageSize") || 20);

    const orgScope = await getMiniOrgScope(ctx);
    if (classId) {
      // 教师视角：仅员工可查班级作业，且非特权角色须为本班教师（防同 org 跨班枚举作业列表）。
      if (ctx.userType !== "staff") return forbidden("仅教师可查看班级作业");
      if (!isPrivilegedForRowFilter(ctx.roles)) {
        try { await assertTeacherOwnsClass(classId, ctx.userId); }
        catch { return forbidden("非本班教师，无权查看该班作业"); }
      }
      const result = await queryHomeworks(classId, orgScope, page, pageSize, 1); // 只返回已发布
      return paginated(result.data, result.total, result.page, result.pageSize);
    }

    if (studentId) {
      // 家长视角：studentId 必须属于本家长（防越权读他人孩子作业）。
      const denied = assertParentOwnsStudent(ctx, studentId);
      if (denied) return denied;
      const result = await getStudentHomeworks(studentId, page, pageSize);
      return paginated(result.data, result.total, result.page, result.pageSize);
    }

    return error("VALIDATION_ERROR", "请指定 classId 或 studentId");
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withMiniAuth(handleGet);
