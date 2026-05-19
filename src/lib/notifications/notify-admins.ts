/**
 * 给指定角色批量发站内消息（默认 super_admin + campus_admin）。
 *
 * 幂等：同 type+relatedId 已存在则跳过；relatedId 同时充当批次幂等键。
 * 注意：当前为「先查后写」无 DB unique 约束兜底，单进程 cron 无并发风险；
 * 若未来扩多实例需给 Notification 加 @@unique([type, relatedId, userId])。
 */

import { prisma } from "@/lib/prisma";
import type { Prisma } from "@prisma/client";

export interface NotifyAdminsInput {
  type: string;
  title: string;
  body: Prisma.InputJsonValue;
  relatedType: string;
  relatedId: string;
  roleCodes?: string[];
}

export type NotifyResult =
  | { sent: number; skipped: null }
  | { sent: 0; skipped: "exists" | "no_recipients" };

export async function notifyAdmins(input: NotifyAdminsInput): Promise<NotifyResult> {
  const roleCodes = input.roleCodes ?? ["super_admin", "campus_admin"];

  const existing = await prisma.notification.findFirst({
    where: { type: input.type, relatedId: input.relatedId },
    select: { id: true },
  });
  if (existing) return { sent: 0, skipped: "exists" };

  const recipients = await prisma.user.findMany({
    where: {
      status: 1,
      userRoles: { some: { role: { code: { in: roleCodes } } } },
    },
    select: { id: true },
  });
  if (recipients.length === 0) return { sent: 0, skipped: "no_recipients" };

  await prisma.notification.createMany({
    data: recipients.map((r) => ({
      userId: r.id,
      type: input.type,
      title: input.title,
      body: input.body,
      relatedType: input.relatedType,
      relatedId: input.relatedId,
    })),
  });

  return { sent: recipients.length, skipped: null };
}
