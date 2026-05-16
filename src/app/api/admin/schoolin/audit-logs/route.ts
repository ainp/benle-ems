/**
 * GET /api/admin/schoolin/audit-logs
 * 校英 SchoolIn 审计日志查询（合规追溯）
 *
 * 权限：settings:read（仅 super_admin / campus_admin）
 * Query: userId / action / targetSchoolDictId / startDate / endDate / page / pageSize
 */

import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { paginated, serverError } from "@/lib/api-response";
import { queryAuditLogs, SCHOOLIN_AUDIT_ACTIONS, type SchoolInAuditAction } from "@/services/schoolin-audit.service";

async function handleGet(request: NextRequest, _ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const page = Math.max(1, parseInt(sp.get("page") || "1", 10));
    const pageSize = Math.min(100, Math.max(1, parseInt(sp.get("pageSize") || "30", 10)));

    const actionRaw = sp.get("action");
    const action = actionRaw && (SCHOOLIN_AUDIT_ACTIONS as readonly string[]).includes(actionRaw)
      ? (actionRaw as SchoolInAuditAction)
      : undefined;

    const result = await queryAuditLogs({
      userId: sp.get("userId") || undefined,
      action,
      targetSchoolDictId: sp.get("targetSchoolDictId") || undefined,
      startDate: sp.get("startDate") ? new Date(sp.get("startDate")!) : undefined,
      endDate: sp.get("endDate") ? new Date(sp.get("endDate")!) : undefined,
      page,
      pageSize,
    });

    return paginated(result.data, result.total, page, pageSize);
  } catch (e) {
    return serverError(e, "查询审计日志失败");
  }
}

export const GET = withAuth(handleGet, { permission: "settings:read" });
