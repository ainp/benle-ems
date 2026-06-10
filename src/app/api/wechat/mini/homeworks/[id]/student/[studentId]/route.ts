import { NextRequest } from "next/server";
import { withMiniAuth, assertParentOwnsStudent, type MiniAuthContext } from "@/lib/mini-auth";
import { getMiniOrgScope } from "@/lib/mini-org-scope";
import { submitHomeworkSchema } from "@/schemas/homework";
import { submitHomework, getHomeworkDetail, assertStudentInHomeworkClass } from "@/services/homework.service";
import { success, error, forbidden } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string; studentId: string }> };

/** GET /api/wechat/mini/homeworks/[id]/student/[studentId] — 获取学生视角的作业详情 */
async function handleGet(_request: NextRequest, ctx: MiniAuthContext, { params }: RouteParams) {
  try {
    const { id, studentId } = await params;
    // 家长视角：① studentId 属于本家长 ② 该学生在本作业班级（防读非本班作业内容，Codex P1）。
    const denied = assertParentOwnsStudent(ctx, studentId);
    if (denied) return denied;
    try { await assertStudentInHomeworkClass(id, studentId); }
    catch { return forbidden("该学生不属于此作业班级"); }
    const orgScope = await getMiniOrgScope(ctx);
    const homework = await getHomeworkDetail(id, orgScope);
    if (!homework) return error("NOT_FOUND", "作业不存在", 404);

    // 只返回该学生的提交信息
    const mySubmission = homework.students.find((s) => s.studentId === studentId) || null;

    return success({
      id: homework.id,
      title: homework.title,
      content: homework.content,
      contentFormat: homework.contentFormat,
      expiryDate: homework.expiryDate,
      status: homework.status,
      createdAt: homework.createdAt,
      requireImage: homework.requireImage,
      requireAudio: homework.requireAudio,
      requireVideo: homework.requireVideo,
      creator: homework.creator,
      class: homework.class,
      attachments: homework.attachments,
      submission: mySubmission,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

/** POST /api/wechat/mini/homeworks/[id]/student/[studentId] — 家长提交作业 */
async function handlePost(request: NextRequest, ctx: MiniAuthContext, { params }: RouteParams) {
  try {
    const { id, studentId } = await params;
    // 家长视角：① studentId 属于本家长 ② 该学生在本作业班级（防给孩子注入跨班提交，Codex P1）。
    const denied = assertParentOwnsStudent(ctx, studentId);
    if (denied) return denied;
    try { await assertStudentInHomeworkClass(id, studentId); }
    catch { return forbidden("该学生不属于此作业班级"); }
    const body = await request.json();
    const parsed = submitHomeworkSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const result = await submitHomework(id, studentId, parsed.data);
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "提交失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withMiniAuth<RouteParams>(handleGet);
export const POST = withMiniAuth<RouteParams>(handlePost);
