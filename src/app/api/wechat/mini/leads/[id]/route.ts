/**
 * GET /api/wechat/mini/leads/[id]
 * 小程序线索详情（含 follow-ups / visits / referrals 时间线）
 *
 * 行级权限：销售仅可访问自己名下线索；管理员/前台不限制
 */

import { NextRequest } from "next/server";
import {
  withMiniAuth,
  assertMarketingRole,
  getMiniSalesScope,
  type MiniAuthContext,
} from "@/lib/mini-auth";
import { success, notFound, forbidden, serverError } from "@/lib/api-response";
import { getLeadById } from "@/services/lead.service";

type RouteParams = { params: Promise<{ id: string }> };

async function handleGet(
  _request: NextRequest,
  ctx: MiniAuthContext,
  { params }: RouteParams,
) {
  try {
    const denied = assertMarketingRole(ctx);
    if (denied) return denied;

    const { id } = await params;
    // M2.5 批 1：mini 端 v1 暂不做 org 边界（销售已被 salesUserId 行级过滤兜底）；批 5 统一接入
    const lead = await getLeadById(id, { orgIds: [], orgScopeAll: true });
    if (!lead) return notFound("线索不存在");

    const salesScope = getMiniSalesScope(ctx);
    if (salesScope && lead.salesUserId !== salesScope) {
      return forbidden("无权访问他人线索");
    }

    return success(lead);
  } catch (e) {
    return serverError(e, "查询线索详情失败");
  }
}

export const GET = withMiniAuth(handleGet);
