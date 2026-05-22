import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, notFound, forbidden, serverError } from "@/lib/api-response";
import { getOrganizationById } from "@/services/organization.service";

/**
 * GET /api/organizations/[id] — 单条加盟商详情
 *
 * 权限：franchise:read
 * 行级裁剪：受限用户仅能查自家所属 orgIds 中的主体
 */
async function handleGet(
  _req: NextRequest,
  ctx: AuthContext,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params;
    const org = await getOrganizationById(id);
    if (!org) return notFound("加盟商不存在");
    if (!ctx.orgScopeAll && !ctx.orgIds.includes(id)) {
      return forbidden("无权访问该加盟商");
    }
    return success(org);
  } catch (e) {
    return serverError(e, "查询加盟商详情失败");
  }
}

export const GET = withAuth(handleGet, { permission: "franchise:read" });
