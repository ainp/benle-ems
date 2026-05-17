/**
 * 销售线索行级访问校验 helper（PC 端）
 *
 * 与 mini-auth.getMiniSalesScope 对称：sales 角色只能访问/操作自己名下 lead；
 * super_admin / campus_admin / receptionist 等放行。
 *
 * 用法：
 *   const denied = await assertSalesOwnsLead(ctx, leadId);
 *   if (denied) return denied; // 直接返回 forbidden/notFound
 */

import type { NextResponse } from "next/server";
import { prisma } from "./prisma";
import type { AuthContext } from "./with-auth";
import { forbidden, notFound } from "./api-response";

/** 返回 null 表示通过；返回 NextResponse 表示拦截 */
export async function assertSalesOwnsLead(
  ctx: AuthContext,
  leadId: string,
): Promise<NextResponse | null> {
  if (ctx.isSuperAdmin) return null;
  if (!ctx.roles.includes("sales")) return null;
  const lead = await prisma.lead.findUnique({
    where: { id: leadId },
    select: { salesUserId: true, deletedAt: true },
  });
  if (!lead || lead.deletedAt) return notFound("线索不存在");
  if (lead.salesUserId !== ctx.userId) return forbidden("无权访问他人线索");
  return null;
}
