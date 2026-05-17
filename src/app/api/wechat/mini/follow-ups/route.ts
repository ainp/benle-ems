/**
 * POST /api/wechat/mini/follow-ups
 * 小程序快速记录跟进
 *
 * 行级权限：销售仅可对自己名下线索 / 学生 提交跟进；管理员/前台不限制
 */

import { NextRequest } from "next/server";
import {
  withMiniAuth,
  assertMarketingRole,
  getMiniSalesScope,
  type MiniAuthContext,
} from "@/lib/mini-auth";
import { success, error, forbidden, serverError } from "@/lib/api-response";
import { createFollowUpSchema } from "@/schemas/follow-up";
import { createFollowUp } from "@/services/follow-up.service";
import { prisma } from "@/lib/prisma";

async function handlePost(request: NextRequest, ctx: MiniAuthContext) {
  try {
    const denied = assertMarketingRole(ctx);
    if (denied) return denied;

    const body = await request.json();
    if (!body.campusId && ctx.campusIds[0]) body.campusId = ctx.campusIds[0];

    const parsed = createFollowUpSchema.safeParse(body);
    if (!parsed.success) {
      return error("VALIDATION_ERROR", parsed.error.issues[0].message);
    }

    const salesScope = getMiniSalesScope(ctx);
    if (salesScope && parsed.data.leadId) {
      const lead = await prisma.lead.findUnique({
        where: { id: parsed.data.leadId },
        select: { salesUserId: true },
      });
      if (lead && lead.salesUserId !== salesScope) {
        return forbidden("无权对他人线索写跟进");
      }
    }

    const result = await createFollowUp(parsed.data, ctx.userId);
    return success(result);
  } catch (e) {
    return serverError(e, "创建跟进失败");
  }
}

export const POST = withMiniAuth(handlePost);
