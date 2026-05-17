/**
 * GET /api/wechat/mini/leads/board/counts
 * 小程序销售看板 KPI（未跟进总数 + 三种分类 + 今日新增数）
 */

import { NextRequest } from "next/server";
import {
  withMiniAuth,
  assertMarketingRole,
  getMiniSalesScope,
  type MiniAuthContext,
} from "@/lib/mini-auth";
import { success, error, serverError } from "@/lib/api-response";
import { getLeadBoardCounts } from "@/services/lead-board.service";

async function handleGet(request: NextRequest, ctx: MiniAuthContext) {
  try {
    const denied = assertMarketingRole(ctx);
    if (denied) return denied;

    const campusId = request.nextUrl.searchParams.get("campusId") || ctx.campusIds[0];
    if (!campusId) return error("VALIDATION_ERROR", "campusId 必填且用户必须绑定校区");

    const counts = await getLeadBoardCounts({ campusId, salesUserId: getMiniSalesScope(ctx) });
    return success(counts);
  } catch (e) {
    return serverError(e, "查询看板失败");
  }
}

export const GET = withMiniAuth(handleGet);
