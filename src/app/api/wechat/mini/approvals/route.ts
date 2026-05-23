/**
 * 小程序审批列表 API
 * GET: 查询当前用户的待审批订单
 */

import { NextRequest } from "next/server";
import { withMiniAuth } from "@/lib/mini-auth";
import { success, forbidden } from "@/lib/api-response";
import { queryPendingApprovals } from "@/services/order-approval.service";
import { getMiniOrgScope } from "@/lib/mini-org-scope";

export const GET = withMiniAuth(async (_request: NextRequest, ctx) => {
  // 审批列表仅员工可访问 —— 家长视角 getMiniOrgScope 返回 orgScopeAll=true，
  // 会让 batch 2 加入的 service 层 org 守卫直通，必须在路由层挡住。
  if (ctx.userType !== "staff") return forbidden("仅员工可访问审批列表");
  const orgScope = await getMiniOrgScope(ctx);
  const approvals = await queryPendingApprovals(ctx.userId, orgScope);
  return success(approvals);
});
