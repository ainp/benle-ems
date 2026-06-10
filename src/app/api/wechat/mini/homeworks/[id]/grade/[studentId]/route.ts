import { NextRequest } from "next/server";
import { withMiniAuth, type MiniAuthContext } from "@/lib/mini-auth";
import { getMiniOrgScope } from "@/lib/mini-org-scope";
import { isPrivilegedForRowFilter } from "@/lib/permissions";
import { gradeSubmissionSchema } from "@/schemas/homework";
import { gradeSubmission, assertTeacherOwnsHomework } from "@/services/homework.service";
import { success, error, forbidden } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string; studentId: string }> };

/** PUT /api/wechat/mini/homeworks/[id]/grade/[studentId] — 老师批改（小程序端） */
async function handlePut(request: NextRequest, ctx: MiniAuthContext, { params }: RouteParams) {
  try {
    if (ctx.userType !== "staff") return forbidden("仅教师可批改作业");
    const { id, studentId } = await params;
    const body = await request.json();
    const parsed = gradeSubmissionSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    // 非特权角色（teacher）须校验拥有该作业的班级（与 annotate 同款行级守卫）。
    if (!isPrivilegedForRowFilter(ctx.roles)) {
      try { await assertTeacherOwnsHomework(id, ctx.userId); }
      catch { return forbidden("非本班教师，无权批改该作业"); }
    }

    const orgScope = await getMiniOrgScope(ctx);
    const result = await gradeSubmission(id, studentId, parsed.data, ctx.userId, orgScope);
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "批改失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const PUT = withMiniAuth<RouteParams>(handlePut);
