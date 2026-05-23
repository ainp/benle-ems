/**
 * GET /api/wechat/mini/leads/board/counts
 * 小程序销售看板 KPI（未跟进总数 + 三种分类 + 今日新增数）
 *
 * P1-6 不传 campusId 时按 ctx.campusIds 全聚合（对齐 mini-workbench badge 跨校区求和语义）；
 *      传了 campusId 走单校区（兼容明确切换场景）。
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

    const campusIdParam = request.nextUrl.searchParams.get("campusId");
    const campusId: string | string[] = campusIdParam ?? ctx.campusIds;
    if ((Array.isArray(campusId) && campusId.length === 0) || campusId === "") {
      return error("VALIDATION_ERROR", "campusId 必填且用户必须绑定校区");
    }

    // M2.5 批 1：mini 端 v1 暂不做 org 边界；批 5 统一接入
    const counts = await getLeadBoardCounts({
      campusId,
      salesUserId: getMiniSalesScope(ctx),
      orgScope: { orgIds: [], orgScopeAll: true },
    });
    return success(counts);
  } catch (e) {
    return serverError(e, "查询看板失败");
  }
}

export const GET = withMiniAuth(handleGet);
