import { NextRequest } from "next/server";
import { withMiniAuth, type MiniAuthContext } from "@/lib/mini-auth";
import { getMiniOrgScope } from "@/lib/mini-org-scope";
import { isPrivilegedForRowFilter } from "@/lib/permissions";
import { saveAnnotationSchema } from "@/schemas/homework";
import { saveAnnotation, assertTeacherOwnsAttachment } from "@/services/homework.service";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/** PUT /api/wechat/mini/homework-attachments/[id]/annotate — 小程序教师保存图片批改标注 */
async function handlePut(request: NextRequest, ctx: MiniAuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;

    // staff 身份基础限制：家长不允许批注
    if (ctx.userType !== "staff") {
      return error("FORBIDDEN", "仅教师可批注作业", 403);
    }

    const body = await request.json();
    const parsed = saveAnnotationSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    if (!isPrivilegedForRowFilter(ctx.roles)) {
      await assertTeacherOwnsAttachment(id, ctx.userId);
    }

    const orgScope = await getMiniOrgScope(ctx);
    const result = await saveAnnotation(id, parsed.data, orgScope);
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "保存标注失败";
    return error("FORBIDDEN_OR_FAILED", message, 403);
  }
}

export const PUT = withMiniAuth<RouteParams>(handlePut);
