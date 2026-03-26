/**
 * 小程序审批列表 API
 * GET: 查询当前用户的待审批订单
 */

import { NextRequest } from "next/server";
import { withMiniAuth } from "@/lib/mini-auth";
import { success } from "@/lib/api-response";
import { queryPendingApprovals } from "@/services/order-approval.service";

export const GET = withMiniAuth(async (_request: NextRequest, ctx) => {
  const approvals = await queryPendingApprovals(ctx.userId);
  return success(approvals);
});
