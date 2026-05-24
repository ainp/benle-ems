import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { reviewSuperviseSchema } from "@/schemas/finance";
import { reviewSupervisePay } from "@/services/finance.service";
import { success, error } from "@/lib/api-response";
import { getDataScope } from "@/lib/data-scope";
import { canAccessCampus } from "@/lib/campus-scope";
import { prisma } from "@/lib/prisma";

type RouteParams = { params: Promise<{ id: string }> };

/** POST /api/supervise-pays/[id]/review — 审核监管支付 */
async function handlePost(request: NextRequest, ctx: AuthContext, { params }: RouteParams) {
  try {
    const { id } = await params;

    // 行级权限检查：校区级角色只能审核本校区的监管支付
    const scope = getDataScope(ctx);
    if (scope === "campus") {
      const sp = await prisma.supervisePay.findUnique({
        where: { id },
        select: { campusId: true },
      });
      if (!sp) return error("NOT_FOUND", "监管支付记录不存在", 404);
      if (!canAccessCampus(ctx, sp.campusId)) {
        return error("FORBIDDEN", "无权审核其他校区的监管支付", 403);
      }
    }

    const body = await request.json();
    const parsed = reviewSuperviseSchema.safeParse(body);
    if (!parsed.success) return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    const result = await reviewSupervisePay(id, parsed.data, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "审核失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost, { permission: "finance:write" });
