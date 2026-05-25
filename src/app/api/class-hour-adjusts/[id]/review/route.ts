import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { reviewAdjustSchema } from "@/schemas/class-hour";
import { reviewAdjust } from "@/services/class-hour.service";
import { success, error } from "@/lib/api-response";
import { getDataScope } from "@/lib/data-scope";
import { canAccessCampus } from "@/lib/campus-scope";
import { prisma } from "@/lib/prisma";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/class-hour-adjusts/[id]/review — 审核课时调整 */
async function handlePost(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;

    // 行级权限检查：校区级角色只能审核本校区的调整
    const scope = getDataScope(ctx);
    if (scope === "campus") {
      const adjust = await prisma.classHourAdjust.findUnique({
        where: { id },
        select: { campusId: true },
      });
      if (!adjust) return error("NOT_FOUND", "调整记录不存在", 404);
      if (!canAccessCampus(ctx, adjust.campusId)) {
        return error("FORBIDDEN", "无权审核其他校区的课时调整", 403);
      }
    }

    const body = await request.json();
    const parsed = reviewAdjustSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);

    // 使用当前用户 ID 作为审核人
    const result = await reviewAdjust(id, parsed.data, ctx.userId, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "审核失败";
    if (message.includes("不足") || message.includes("已审核")) {
      return error("CONFLICT", message, 409);
    }
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "class-hours:write" });
