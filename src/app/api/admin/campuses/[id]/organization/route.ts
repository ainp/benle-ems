import { NextRequest } from "next/server";
import { z } from "zod";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error, forbidden, serverError } from "@/lib/api-response";
import { isSuperAdmin } from "@/lib/permissions";
import { reassignCampusOrganization } from "@/services/campus.service";

/**
 * PATCH /api/admin/campuses/[id]/organization
 *
 * 重派 Campus.organizationId（M2.3 阶段 5 校区分配 tab）
 * 仅 super_admin 可调；service 层做 HQ↔franchisee 单向 + 同 org 拒绝守卫
 *
 * 入参：{ targetOrganizationId: string }
 */

const bodySchema = z.object({
  targetOrganizationId: z.string().min(1, "缺少目标主体 ID"),
}).strict();

async function handlePatch(
  request: NextRequest,
  ctx: AuthContext,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    if (!isSuperAdmin(ctx.roles)) {
      return forbidden("仅 super_admin 可重派校区归属");
    }
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return error("VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "入参不合法");
    }
    const result = await reassignCampusOrganization(id, parsed.data.targetOrganizationId);
    return success(result);
  } catch (e) {
    return serverError(e, "重派校区归属失败");
  }
}

export const PATCH = withAuth(handlePatch);
