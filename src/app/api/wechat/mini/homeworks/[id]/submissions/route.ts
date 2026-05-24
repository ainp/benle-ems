import { NextRequest } from "next/server";
import { withMiniAuth, type MiniAuthContext } from "@/lib/mini-auth";
import { getMiniOrgScope } from "@/lib/mini-org-scope";
import { getHomeworkDetail } from "@/services/homework.service";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * GET /api/wechat/mini/homeworks/[id]/submissions
 * 老师查看某作业的全部学生提交列表（含附件）
 */
async function handleGet(_request: NextRequest, ctx: MiniAuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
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
