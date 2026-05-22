/**
 * 加盟商运营看板 API（HQ 视角，M3-A 第五批 — 2026-05-21）
 *
 * GET /api/admin/franchise/dashboard?from=YYYY-MM&to=YYYY-MM
 *
 * 权限：仅 HQ（orgScopeAll=true，含 super_admin / hq_admin / hq_finance / hq_bd）可访问
 *   - 加盟商账号（orgScopeAll=false）→ 403
 *   - 普通员工 sales/teacher/receptionist → 403
 */

import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error, serverError, forbidden } from "@/lib/api-response";
import { franchiseDashboardQuerySchema } from "@/schemas/franchise-settlement";
import { getFranchiseDashboard } from "@/services/franchise-dashboard.service";

async function handleGet(req: NextRequest, ctx: AuthContext) {
  if (!ctx.orgScopeAll) {
    return forbidden("仅总部账号可访问加盟商运营看板");
  }
  try {
    const sp = req.nextUrl.searchParams;
    const parsed = franchiseDashboardQuerySchema.safeParse({
      from: sp.get("from") ?? undefined,
      to: sp.get("to") ?? undefined,
    });
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      const code = first?.code === "unrecognized_keys" ? "FORBIDDEN_FIELD" : "VALIDATION_ERROR";
      return error(code, first?.message ?? "查询参数不合法");
    }
    const data = await getFranchiseDashboard(parsed.data);
    return success(data);
  } catch (e) {
    return serverError(e, "加载加盟商运营看板失败");
  }
}

export const GET = withAuth(handleGet);
