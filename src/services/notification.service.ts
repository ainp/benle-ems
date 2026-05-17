import { prisma } from "@/lib/prisma";

export type NotificationOwner = { userId: string } | { memberUserId: string };

/**
 * 把 Notification.readAt 标记为已读
 * 用 updateMany 单查询完成「行级校验 owner + 幂等（已读返回 0）+ 状态变更」三件事，避免 TOCTOU
 * 调用方拿不到 NOT_FOUND vs FORBIDDEN vs 已读 的区分（业务上对外可模糊）
 */
export async function markNotificationRead(id: string, owner: NotificationOwner) {
  const result = await prisma.notification.updateMany({
    where: { id, readAt: null, ...owner },
    data: { readAt: new Date() },
  });
  return { updated: result.count > 0 };
}
