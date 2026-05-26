import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
import type { Prisma } from "@prisma/client";
import { sendApprovalResultNotification } from "./wechat-notification.service";
import { generateClassHoursForOrder } from "./class-hour-generator";
import { upsertOrderDoc, upsertRefundDoc, fireSearchSync } from "./search.service";
import { resolveRefundOrgIdInTx } from "@/lib/prisma-org-extension";
import { withOrgScope, type OrgScopeInput } from "@/lib/org-scope";

function genRefundNo(): string {
  const d = new Date();
  const date = [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("");
  return `R${date}${String(Math.floor(Math.random() * 999999)).padStart(6, "0")}`;
}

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
  comment: string | undefined,
  orgScope: OrgScopeInput,
) {
  // 入口防御：审批人必须可见目标订单所属 organization
  const orderGuard = await prisma.order.findFirst({
    where: withOrgScope({ id: orderId }, orgScope),
    select: { id: true },
  });
  if (!orderGuard) throw new Error("订单不存在");

  await runScopedTx(async (tx) => {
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
        // 课时入账（lessons #135）：审批通过 + 钱已到客户口袋 → 生成 ClassHour
        await generateClassHoursForOrder(tx, orderId, "payment", payment.id);
      }
    }
  });

  // 异步推送审批结果通知到微信（不阻塞审批流程）
  void sendApprovalResultNotification(orderId, "approved");
  fireSearchSync("order:approve", upsertOrderDoc(orderId));
}

/** 拒绝审批 */
export async function rejectOrder(
  orderId: string,
  approverUserId: string,
  comment: string,
  orgScope: OrgScopeInput,
) {
  // 入口防御：审批人必须可见目标订单所属 organization
  const orderGuard = await prisma.order.findFirst({
    where: withOrgScope({ id: orderId }, orgScope),
    select: { id: true },
  });
  if (!orderGuard) throw new Error("订单不存在");

  let createdRefundId: string | null = null;
  await runScopedTx(async (tx) => {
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
        // 已扣款（wechat/alipay 回调或 offline 通过审核）→ 不可删
        // 1) Payment.reviewStatus=3「对账异常」（详情页徽章已配合渲染）
        // 2) 自动生成 Refund(refundType=5)「审批拒退」工单 → 进入「财务管理 / 退款审批」列表
        //    财务通过该工单时回收 ClassHour + 释放副作用 + Order 5→30 + Payment 10→20
        // 3) Outbox + OrderStatusLog 保留，作为告警 + 审计冗余
        const order = await tx.order.findUniqueOrThrow({
          where: { id: orderId },
          select: {
            status: true,
            no: true,
            studentId: true,
            campusId: true,
            items: { select: { courseId: true }, take: 1 },
          },
        });
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            reviewStatus: 3,
            reviewerId: approverUserId,
            reviewComment: `订单审批被拒：${comment}`,
            reviewTime: new Date(),
          },
        });

        // 幂等：同一 paymentId 已有 refundType=5 工单则不重复建（防止审批被多次操作）
        const existingRefund = await tx.refund.findFirst({
          where: { paymentId: payment.id, refundType: 5, approvalStatus: { in: [0, 1] } },
          select: { id: true },
        });
        if (!existingRefund) {
          const refundOrgId = await resolveRefundOrgIdInTx(tx, {
            campusId: order.campusId,
            paymentId: payment.id,
            orderId,
          });
          const createdRefund = await tx.refund.create({
            data: {
              no: genRefundNo(),
              refundType: 5,
              paymentId: payment.id,
              studentId: order.studentId,
              courseId: order.items[0]?.courseId ?? null,
              campusId: order.campusId,
              organizationId: refundOrgId,
              refundPrice: payment.price,
              reason: `订单审批被拒，需退还客户已付款：${comment}`,
              approvalStatus: 0,
              operatorId: approverUserId,
              status: 0,
              plan: {
                mode: "approval_rejected",
                orderId,
                orderNo: order.no,
                paymentId: payment.id,
                payMethod: payment.payMethod ?? "unknown",
                channelOrderNo: payment.channelOrderNo,
                approverComment: comment,
              } as Prisma.InputJsonValue,
            },
          });
          createdRefundId = createdRefund.id;
        }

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

  void sendApprovalResultNotification(orderId, "rejected");
  fireSearchSync("order:reject", upsertOrderDoc(orderId));
  if (createdRefundId) {
    fireSearchSync("refund:from-approval-reject", upsertRefundDoc(createdRefundId));
  }
}

/** 查询待我审批的订单 */
export async function queryPendingApprovals(approverUserId: string, orgScope: OrgScopeInput) {
  // OrderApproval 表无 organizationId 直接列，按 order.organizationId 嵌套过滤
  // 仅 super_admin 时 orderWhere 为空对象 → 不挂 order 嵌套（保留原 batch 2 前业务语义：含已取消/已软删 order 的孤儿 approval）
  const orderWhere = withOrgScope({}, orgScope);
  const where: Record<string, unknown> = {
    status: 1,
    approverUserId,
  };
  if (Object.keys(orderWhere).length > 0) {
    where.order = orderWhere;
  }
  return prisma.orderApproval.findMany({
    where,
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
