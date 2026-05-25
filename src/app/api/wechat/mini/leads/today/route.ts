/**
 * GET /api/wechat/mini/leads/today
 * 小程序今日新增 Lead 列表
 *
 * P1-6 不传 campusId 时按 ctx.campusIds 全聚合（与 board/counts 一致）。
 */

import { NextRequest } from "next/server";
import {
  withMiniAuth,
  assertMarketingRole,
  getMiniSalesScope,
  type MiniAuthContext,
} from "@/lib/mini-auth";
import { paginated, error, serverError } from "@/lib/api-response";
import { getMiniOrgScope } from "@/lib/mini-org-scope";
import { getNewLeadsToday } from "@/services/lead-board.service";

async function handleGet(request: NextRequest, ctx: MiniAuthContext) {
  try {
    const denied = assertMarketingRole(ctx);
    if (denied) return denied;

    const sp = request.nextUrl.searchParams;
    const campusIdParam = sp.get("campusId");
    const campusId: string | string[] = campusIdParam ?? ctx.campusIds;
    if ((Array.isArray(campusId) && campusId.length === 0) || campusId === "") {
      return error("VALIDATION_ERROR", "campusId 必填");
    }

    const page = Math.max(1, parseInt(sp.get("page") || "1", 10) || 1);
    const pageSize = Math.min(50, Math.max(1, parseInt(sp.get("pageSize") || "20", 10) || 20));

    const result = await getNewLeadsToday(
      // M2.5 批 5：现场派生 mini org scope（双源 union）
      { campusId, salesUserId: getMiniSalesScope(ctx), orgScope: await getMiniOrgScope(ctx) },
      { page, pageSize },
    );
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    return serverError(e, "查询失败");
  }
}

export const GET = withMiniAuth(handleGet);
