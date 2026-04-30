import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error, forbidden } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";
import { prisma } from "@/lib/prisma";
import {
  scanUserActiveDependencies,
  DEPENDENCY_LABELS,
} from "@/services/user-dependencies.service";
import { getEligibleSuccessors } from "@/services/user-transfer.service";

/**
 * GET /api/users/[id]/dependencies
 * 转岗向导 Step 1：返回该用户的活跃业务依赖统计 + 候选接收人
 */
async function handleGet(
  req: NextRequest,
  ctx: AuthContext,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!id) return error("VALIDATION_ERROR", "缺少用户 ID");

  // campus_admin 只能查自己管辖校区的用户
  if (!isSuperAdmin(ctx.roles)) {
    const target = await prisma.user.findUnique({
      where: { id },
      include: { userCampuses: { select: { campusId: true } } },
    });
    if (!target) return error("NOT_FOUND", "用户不存在", 404);
    const targetCampusIds = target.userCampuses.map((uc) => uc.campusId);
    const overlap = targetCampusIds.some((cId) => ctx.campusIds.includes(cId));
    if (!overlap) return forbidden("只能查询自己管辖校区的用户");
  }

  const includeOtherRoles = req.nextUrl.searchParams.get("includeOtherRoles") === "true";

  const [counts, eligible] = await Promise.all([
    scanUserActiveDependencies(id),
    getEligibleSuccessors(id, includeOtherRoles),
  ]);

  return success({
    counts,
    labels: DEPENDENCY_LABELS,
    fromUserRoles: eligible.fromUserRoles,
    fromUserCampusIds: eligible.fromUserCampusIds,
    candidates: eligible.candidates,
  });
}

export const GET = withAuth(handleGet, { permission: "settings:write" });
