/**
 * GET /api/wechat/mini/leads/today
 * 小程序今日新增 Lead 列表
 */

import { NextRequest } from "next/server";
import {
  withMiniAuth,
  assertMarketingRole,
  getMiniSalesScope,
  type MiniAuthContext,
} from "@/lib/mini-auth";
import { paginated, error, serverError } from "@/lib/api-response";
import { getNewLeadsToday } from "@/services/lead-board.service";

async function handleGet(request: NextRequest, ctx: MiniAuthContext) {
  try {
    const denied = assertMarketingRole(ctx);
    if (denied) return denied;

    const sp = request.nextUrl.searchParams;
    const campusId = sp.get("campusId") || ctx.campusIds[0];
    if (!campusId) return error("VALIDATION_ERROR", "campusId 必填");

    const page = Math.max(1, parseInt(sp.get("page") || "1", 10) || 1);
    const pageSize = Math.min(50, Math.max(1, parseInt(sp.get("pageSize") || "20", 10) || 20));

    const result = await getNewLeadsToday(
      { campusId, salesUserId: getMiniSalesScope(ctx) },
      { page, pageSize },
    );
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    return serverError(e, "查询失败");
  }
}

export const GET = withMiniAuth(handleGet);
