import { NextRequest } from "next/server";
import { withMiniAuth, type MiniAuthContext } from "@/lib/mini-auth";
import { getMiniOrgScope } from "@/lib/mini-org-scope";
import { isPrivilegedForRowFilter } from "@/lib/permissions";
import { getAttachmentForAnnotate, assertTeacherOwnsAttachment } from "@/services/homework.service";
import { success, error } from "@/lib/api-response";

type RouteParams = { params: Promise<{ id: string }> };

/** GET /api/wechat/mini/homework-attachments/[id] — 教师批注页拉单个附件详情 */
async function handleGet(_request: NextRequest, ctx: MiniAuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;
    if (ctx.userType !== "staff") return error("FORBIDDEN", "仅教师可访问", 403);

    if (!isPrivilegedForRowFilter(ctx.roles)) {
      await assertTeacherOwnsAttachment(id, ctx.userId);
    }

    const orgScope = await getMiniOrgScope(ctx);
    const att = await getAttachmentForAnnotate(id, orgScope);
    if (!att) return error("NOT_FOUND", "附件不存在", 404);
    return success(att);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("FORBIDDEN_OR_FAILED", message, 403);
  }
}

export const GET = withMiniAuth<RouteParams>(handleGet);
