import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error, serverError } from "@/lib/api-response";
import { listCampusesByOrganization } from "@/services/campus.service";

/**
 * GET /api/admin/campuses/by-organization?organizationId=xxx
 *
 * 查询指定 Organization 名下的所有 Campus（M2.3 阶段 5 校区分配 tab）
 * 权限：franchise:read（管理员 + 财务可见；service 层未做行级裁剪，
 *       因为本接口的 organizationId 入参已经是显式过滤条件）
 */
async function handleGet(request: NextRequest, ctx: AuthContext) {
  try {
    const organizationId = request.nextUrl.searchParams.get("organizationId");
    if (!organizationId) {
      return error("VALIDATION_ERROR", "缺少 organizationId");
    }
    // 受限用户仅能查自家 orgIds 中的主体
    if (!ctx.orgScopeAll && !ctx.orgIds.includes(organizationId)) {
      return error("FORBIDDEN", "无权查询该主体校区", 403);
    }
    const campuses = await listCampusesByOrganization(organizationId);
    return success(campuses);
  } catch (e) {
    return serverError(e, "查询校区失败");
  }
}

export const GET = withAuth(handleGet, { permission: "franchise:read" });
