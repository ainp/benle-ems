/**
 * 小程序审批列表 API
 * GET: 查询当前用户的待审批订单
 */

import { NextRequest } from "next/server";
import { withMiniAuth } from "@/lib/mini-auth";
import { success } from "@/lib/api-response";
import { queryPendingApprovals } from "@/services/order-approval.service";
import { getMiniOrgScope } from "@/lib/mini-org-scope";

export const GET = withMiniAuth(async (_request: NextRequest, ctx) => {
  const orgScope = await getMiniOrgScope(ctx);
  const approvals = await queryPendingApprovals(ctx.userId, orgScope);
  return success(approvals);
});
