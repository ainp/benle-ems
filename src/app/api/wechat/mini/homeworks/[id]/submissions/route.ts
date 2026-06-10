import { NextRequest } from "next/server";
import { withMiniAuth, type MiniAuthContext } from "@/lib/mini-auth";
import { getMiniOrgScope } from "@/lib/mini-org-scope";
import { isPrivilegedForRowFilter } from "@/lib/permissions";
import { getHomeworkDetail, assertTeacherOwnsHomework } from "@/services/homework.service";
import { success, error, forbidden } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/wechat/mini/homeworks/[id]/submissions
 * 老师查看某作业的全部学生提交列表（含附件）
 *
 * 行级权限：这是老师端点（返回全班学生姓名+作业+附件），必须挡住家长——
 * 家长 getMiniOrgScope=orgScopeAll，org 守卫形同虚设，否则家长传任意 homeworkId 即可拿整班隐私。
 * 非特权角色（teacher）再校验"拥有该作业的班级"。
 */
async function handleGet(_request: NextRequest, ctx: MiniAuthContext, { params }: RouteParams) {
  try {
    if (ctx.userType !== "staff") return forbidden("仅教师可查看作业提交");
    const { id } = await params;
    if (!isPrivilegedForRowFilter(ctx.roles)) {
      try { await assertTeacherOwnsHomework(id, ctx.userId); }
      catch { return forbidden("非本班教师，无权查看该作业提交"); }
    }
    const orgScope = await getMiniOrgScope(ctx);
    const homework = await getHomeworkDetail(id, orgScope);
    if (!homework) return error("NOT_FOUND", "作业不存在", 404);

    return success({
      id: homework.id,
      title: homework.title,
      status: homework.status,
      class: homework.class,
      students: homework.students.map((s) => ({
        id: s.id,
        studentId: s.studentId,
        studentName: s.student.name,
        submitted: s.submitted,
        submittedAt: s.submittedAt,
        content: s.content,
        score: s.score,
        feedback: s.feedback,
        gradedAt: s.gradedAt,
        status: s.status,
        attachments: s.attachments,
      })),
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withMiniAuth<RouteParams>(handleGet);
