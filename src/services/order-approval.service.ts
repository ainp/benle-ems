import { prisma } from "@/lib/prisma";
import { sendApprovalResultNotification } from "./wechat-notification.service";
import { generateClassHoursForOrder } from "./class-hour-generator";

// ========== 创建审批 ==========

/**
 * 为使用优惠政策的订单创建审批记录
 * 根据所选政策的 approverType 确定审批人
 */
export async function createOrderApproval(
  orderId: string,
  campusId: string,
  discountPolicyIds: string[]
) {
  // 查询所选政策
  const policies = await prisma.discountPolicy.findMany({
    where: { id: { in: discountPolicyIds } },
    select: { approverType: true, approverUserId: true },
  });

  // 确定审批人：designated(type=2) 优先级高于 campus_admin(type=1)
  const designatedPolicy = policies.find((p) => p.approverType === 2);

  let approverUserId: string | null = null;
  if (designatedPolicy?.approverUserId) {
    // 使用指定审批人
    approverUserId = designatedPolicy.approverUserId;
  } else {
    // 查找校区的 campus_admin
    approverUserId = await findCampusAdmin(campusId);
  }

  return prisma.orderApproval.create({
    data: {
      orderId,
      status: 1, // 待审批
      approverUserId,
    },
  });
}

/** 查找校区的 campus_admin 用户 ID（优先已绑定微信的） */
async function findCampusAdmin(campusId: string): Promise<string | null> {
  const candidates = await prisma.userCampus.findMany({
    where: {
      campusId,
      user: {
        deletedAt: null,
        status: 1,
        userRoles: {
          some: { role: { code: "campus_admin" } },
        },
      },
    },
    select: { userId: true, user: { select: { wechatMpOpenId: true } } },
  });
  if (candidates.length === 0) return null;
  // 优先选已绑定微信的管理员，否则取第一个
  const bound = candidates.find((c) => c.user.wechatMpOpenId);
  return bound?.userId ?? candidates[0].userId;
}

// ========== 审批操作 ==========

/** 通过审批 */
export async function approveOrder(
  orderId: string,
  approverUserId: string,
  comment?: string
) {
  await prisma.$transaction(async (tx) => {
    await tx.orderApproval.update({
      where: { orderId },
      data: {
        status: 2, // 已通过
        approverUserId,
        approverComment: comment,
        approvedAt: new Date(),
      },
    });

    await tx.order.update({
      where: { id: orderId },
      data: { approvalStatus: 2 }, // 已通过
    });

    // v3 状态机：审批通过时根据 Payment 当前状态推 Order
    //   - 财务对账通过（reviewStatus=2 + Payment.status=10）→ Order 推到 10（双通过）
    //   - 已扣款待对账（reviewStatus=1）→ Order 推到 5
    //   - Payment 还未创建 / 已被拒绝 → Order 维持原状态（一般 0）
    const payment = await tx.payment.findUnique({ where: { orderId } });
    if (payment) {
      const isReconciled = payment.status === 10 && payment.reviewStatus === 2;
      const isPendingReconcile = payment.reviewStatus === 1;
      if (isReconciled) {
        await tx.order.update({
          where: { id: orderId },
          data: { status: 10, payTime: new Date() },
        });
        await generateClassHoursForOrder(tx, orderId, "payment", payment.id);
      } else if (isPendingReconcile) {
        await tx.order.update({
          where: { id: orderId },
          data: { status: 5, payTime: payment.successTime ?? new Date() },
        });
      }
    }
  });

  // 异步推送审批结果通知到微信（不阻塞审批流程）
  void sendApprovalResultNotification(orderId, "approved");
}

/** 拒绝审批 */
export async function rejectOrder(
  orderId: string,
  approverUserId: string,
  comment: string
) {
  await prisma.$transaction(async (tx) => {
    await tx.orderApproval.update({
      where: { orderId },
      data: {
        status: 3, // 已拒绝
        approverUserId,
        approverComment: comment,
        approvedAt: new Date(),
      },
    });

    await tx.order.update({
      where: { id: orderId },
      data: { approvalStatus: 3 }, // 已拒绝
    });

    const payment = await tx.payment.findUnique({ where: { orderId } });
    if (payment) {
      if (payment.status === 10) {
        // 已扣款（wechat/alipay 回调或 offline 通过审核）→ 不可删，标对账异常 + 通知财务退款
        // Order.status 维持原值（一般 5），UI 通过 approvalStatus=3 + reviewStatus=3 自然显示"审批被拒+对账异常"
        const order = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            reviewStatus: 3,
            reviewerId: approverUserId,
            reviewComment: `订单审批被拒：${comment}`,
            reviewTime: new Date(),
          },
        });
        await tx.orderStatusLog.create({
          data: {
            orderId,
            fromStatus: order.status,
            toStatus: order.status,
            reasonCode: "approval_rejected_after_paid",
            reason: `订单审批被拒但客户已付款（${payment.payMethod ?? "unknown"}）：${comment}`,
            operatorId: approverUserId,
            metadata: { paymentId: payment.id, payMethod: payment.payMethod, reviewComment: comment },
          },
        });
        await tx.outboxEvent.create({
          data: {
            topic: "approval.rejected_after_paid",
            payload: {
              orderId,
              paymentId: payment.id,
              payMethod: payment.payMethod,
              amount: payment.price,
              approverUserId,
              comment,
              occurredAt: new Date().toISOString(),
            },
          },
        });
      } else {
        // 未到账（凭证待审 / 已取消的孤儿）→ 直接删（保留旧逻辑）
        await tx.payment.delete({ where: { id: payment.id } });
      }
    }
  });

  // 异步推送审批结果通知到微信
  void sendApprovalResultNotification(orderId, "rejected");
}

/** 查询待我审批的订单 */
export async function queryPendingApprovals(approverUserId: string) {
  return prisma.orderApproval.findMany({
    where: {
      status: 1,
      approverUserId,
    },
    include: {
      order: {
        include: {
          student: { select: { id: true, name: true } },
          campus: { select: { id: true, name: true } },
          seller: { select: { id: true, nickname: true, status: true, deletedAt: true, successor: { select: { id: true, nickname: true } } } },
          orderDiscounts: {
            include: {
              discountPolicy: {
                select: { name: true, type: true, value: true, description: true },
              },
            },
          },
          items: {
            select: {
              id: true, courseName: true, skuName: true, period: true,
              originalPrice: true, payPrice: true,
              periods: {
                orderBy: { seqNo: "asc" },
                select: {
                  id: true, seqNo: true, season: true, seasonYear: true,
                  periodHours: true, tuition: true, textbookOriginalPrice: true, textbookPaid: true,
                },
              },
            },
          },
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });
}
