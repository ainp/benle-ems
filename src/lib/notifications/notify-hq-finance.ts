/**
 * 给「总部财务」推站内消息：super_admin（RBAC role） ∪ hq_finance（UserOrganization.scopeRole 挂在 HQ 主体）。
 *
 * 为什么不复用 notifyAdmins + notifyFranchiseUsers 两次调用：
 *   - 二者都用 (type, relatedId) 作幂等键，第一次推完后第二次会被 skipped="exists" 拦截，
 *     hq_finance 永远收不到。必须在单次 createMany 内合并两侧用户。
 *
 * 场景：M3-A 加盟商月度分润触达
 *   - 已确认 → 待付款 / 已付款 → 待核销 / 标记争议
 */

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";

export interface NotifyHqFinanceInput {
  type: string;
  title: string;
  body: Prisma.InputJsonValue;
  relatedType: string;
  relatedId: string;
}

export type NotifyResult =
  | { sent: number; skipped: null }
  | { sent: 0; skipped: "exists" | "no_recipients" | "no_hq" };

export async function notifyHqFinance(input: NotifyHqFinanceInput): Promise<NotifyResult> {
  const existing = await prisma.notification.findFirst({
    where: { type: input.type, relatedId: input.relatedId },
    select: { id: true },
  });
  if (existing) return { sent: 0, skipped: "exists" };

  const hq = await prisma.organization.findUnique({ where: { code: "HQ" }, select: { id: true } });
  if (!hq) return { sent: 0, skipped: "no_hq" };

  const [admins, hqFinanceRels] = await Promise.all([
    prisma.user.findMany({
      where: {
        status: 1,
        userRoles: { some: { role: { code: "super_admin" } } },
      },
      select: { id: true },
    }),
    prisma.userOrganization.findMany({
      where: {
        organizationId: hq.id,
        scopeRole: "hq_finance",
        user: { status: 1 },
      },
      select: { userId: true },
    }),
  ]);

  const userIds = Array.from(new Set([...admins.map((a) => a.id), ...hqFinanceRels.map((r) => r.userId)]));
  if (userIds.length === 0) return { sent: 0, skipped: "no_recipients" };

  await prisma.notification.createMany({
    data: userIds.map((uid) => ({
      userId: uid,
      type: input.type,
      title: input.title,
      body: input.body,
      relatedType: input.relatedType,
      relatedId: input.relatedId,
    })),
  });

  return { sent: userIds.length, skipped: null };
}
