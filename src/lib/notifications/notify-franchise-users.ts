/**
 * 给指定 organization 的 scopeRole 用户批量发站内消息。
 *
 * 与 notifyAdmins 的区别：notifyAdmins 按 RBAC role.code 推送（HQ 平台维度，跨主体）；
 * 本 helper 按 UserOrganization.scopeRole + organizationId 反查（主体维度）。
 *
 * 场景：M3-A 加盟商月度分润触达
 *   - 生成→待确认 / 重置为待确认：scopeRoles=["franchisee_owner","franchisee_admin"]
 *   - 已确认→待付款 / 已付款→待核销 / 争议：scopeRoles=["hq_finance"]（+ 可加 super_admin 双发，见同模块 notifyAdmins）
 *
 * 幂等：同 type+relatedId 已存在则跳过；relatedId 同时充当批次幂等键，
 *      与 notifyAdmins 同款机制，单进程 BullMQ Worker 无并发风险。
 */

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";

export interface NotifyFranchiseUsersInput {
  type: string;
  title: string;
  body: Prisma.InputJsonValue;
  relatedType: string;
  relatedId: string;
  /** 目标主体 ID（HQ 或 franchisee，二选一即可，不限制类型） */
  organizationId: string;
  /** UserOrganization.scopeRole IN (…) */
  scopeRoles: string[];
}

export type NotifyResult =
  | { sent: number; skipped: null }
  | { sent: 0; skipped: "exists" | "no_recipients" };

export async function notifyFranchiseUsers(input: NotifyFranchiseUsersInput): Promise<NotifyResult> {
  if (input.scopeRoles.length === 0) return { sent: 0, skipped: "no_recipients" };

  const existing = await prisma.notification.findFirst({
    where: { type: input.type, relatedId: input.relatedId },
    select: { id: true },
  });
  if (existing) return { sent: 0, skipped: "exists" };

  const rels = await prisma.userOrganization.findMany({
    where: {
      organizationId: input.organizationId,
      scopeRole: { in: input.scopeRoles },
      user: { status: 1 },
    },
    select: { userId: true },
  });
  const userIds = Array.from(new Set(rels.map((r) => r.userId)));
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
