/**
 * 班级-学生关联辅助（Phase 7 已消耗退费/转期）
 *
 * 退费/转期"必须连带退班"的语义：
 *   - 销售/校管对某 OrderItemPeriod 发起按期退费，审批通过后该期已选班；学生应同时退出班级。
 *   - 销售对某 OrderItemPeriod 发起 partial 转期（已消耗课时拆期），审批/激活后原期 classId 被置 null，
 *     学生在原班的位置应让出来给其他同学。
 *
 * 但学生在同一个班可能还有别的 OrderItemPeriod 是"在途"的（比如多个订单/期都派到同一班），
 * 这种情况下不应误退班。本 helper 负责判断"该班还有没有这学生的其他 active 期"。
 *
 * "active 期"判定：
 *   - OrderItemPeriod.refundedAt 为 null（未退费）
 *   - OrderItemPeriod.periodHours - OrderItemPeriod.consumedHours > 0（仍有未消耗课时）
 *   - 所属订单 deletedAt 为 null + status ∈ ACTIVE_PAID_ORDER_STATUSES（5/10/20，已收钱课时可用，与 enrollStudents 一致）
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { ACTIVE_PAID_ORDER_STATUSES } from "@/lib/order-status";

type Tx = Prisma.TransactionClient | PrismaClient;

export interface DetachResult {
  detached: boolean;
  reason: string;
}

/**
 * 仅当学生在该班已无其他 active OrderItemPeriod 时，把 ClassStudent.status 1→2。
 * 若学生从未入班（classStudent 不存在）或已是 2，返回 detached=false + 对应原因。
 */
export async function detachStudentFromClassIfNoActivePeriod(
  tx: Tx,
  classId: string,
  studentId: string,
  excludePeriodId?: string,
): Promise<DetachResult> {
  const classStudent = await tx.classStudent.findUnique({
    where: { classId_studentId: { classId, studentId } },
    select: { status: true },
  });
  if (!classStudent) {
    return { detached: false, reason: "学生未在该班的 ClassStudent 记录中" };
  }
  if (classStudent.status !== 1) {
    return { detached: false, reason: "学生在该班已是非在读状态" };
  }

  const otherActive = await tx.orderItemPeriod.count({
    where: {
      classId,
      refundedAt: null,
      ...(excludePeriodId ? { id: { not: excludePeriodId } } : {}),
      orderItem: {
        order: {
          studentId,
          deletedAt: null,
          status: { in: [...ACTIVE_PAID_ORDER_STATUSES] },
        },
      },
    },
  });

  if (otherActive > 0) {
    return {
      detached: false,
      reason: `学生在该班尚有 ${otherActive} 条 active 期（其他订单/期），保留 ClassStudent`,
    };
  }

  await tx.classStudent.update({
    where: { classId_studentId: { classId, studentId } },
    data: { status: 2 },
  });

  return { detached: true, reason: "已退出该班级（status 1→2）" };
}
