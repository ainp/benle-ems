import { NextRequest } from "next/server";
import { withMiniAuth, type MiniAuthContext } from "@/lib/mini-auth";
import { getMiniOrgScope } from "@/lib/mini-org-scope";
import { gradeSubmissionSchema } from "@/schemas/homework";
import { gradeSubmission } from "@/services/homework.service";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string; studentId: string }> };

/** PUT /api/wechat/mini/homeworks/[id]/grade/[studentId] — 老师批改（小程序端） */
async function handlePut(request: NextRequest, ctx: MiniAuthContext, { params }: RouteParams) {
  try {
    const { id, studentId } = await params;
    const body = await request.json();
    const parsed = gradeSubmissionSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    const orgScope = await getMiniOrgScope(ctx);
    const result = await gradeSubmission(id, studentId, parsed.data, ctx.userId, orgScope);
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "批改失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const PUT = withMiniAuth<RouteParams>(handlePut);
