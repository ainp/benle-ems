import { prisma } from "@/lib/prisma";
import type { PaymentQueryInput, OfflinePaymentInput, OfflineDepositPaymentInput, ReviewPaymentInput } from "@/schemas/finance";
import { generateClassHoursForOrder } from "./class-hour-generator";
import { activatePendingTransfers } from "./period-transfer.service";
import { triggerAgreementPdfGenerationAsync } from "@/lib/period-transfer-helpers";
import { createNativeOrder, closeOrder as closeWechatOrder } from "@/lib/wechat-pay";
import type { DecryptedPaymentNotify } from "@/lib/wechat-pay";
import { createPrecreateOrder, fenToYuan } from "@/lib/alipay";
import type { AlipayNotifyData } from "@/lib/alipay";

// ========== 编号生成 ==========

function generatePaymentNo(prefix = "P"): string {
  const d = new Date();
  const date = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("");
  return `${prefix}${date}${String(Math.floor(Math.random() * 999999)).padStart(6, "0")}`;
}

// 销售主动发起支付前的守卫：审批与支付并行（approvalStatus=1 允许付款），
// 但审批已明确拒绝（approvalStatus=3）的死单必须先「编辑重提交」或「取消订单」，不许再发起支付
function assertOrderPayable(order: { status: number; approvalStatus: number }) {
  if (order.status !== 0) throw new Error("订单状态不允许支付");
  if (order.approvalStatus === 3) {
    throw new Error("订单审批已被拒绝，请通过「编辑重提交」修改优惠后再支付，或直接取消订单");
  }
}

// ========== 支付单 ==========

/** 为订单创建支付单 */
export async function createPaymentForOrder(orderId: string) {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) throw new Error("订单不存在");
  assertOrderPayable(order);
  // 审批中（approvalStatus=1）允许并行创建支付；仅审批已拒绝（=3）会被 assertOrderPayable 拦截

  // 检查是否已有支付单
  const existing = await prisma.payment.findUnique({ where: { orderId } });
  if (existing) return existing;

  return prisma.payment.create({
    data: {
      no: generatePaymentNo(),
      orderId,
      price: order.payPrice,
      status: 0,
      expireTime: new Date(Date.now() + 30 * 60 * 1000), // 30分钟过期
    },
  });
}

/** 查询支付单列表 */
export async function queryPayments(input: PaymentQueryInput) {
  const { orderId, bizType, status, payMethod, subChannel, reviewStatus, startDate, endDate, campusId, page, pageSize } = input;
  const skip = (page - 1) * pageSize;

  const where: Record<string, unknown> = {};
  if (orderId) where.orderId = orderId;
  if (bizType) where.bizType = bizType;
  if (status !== undefined) where.status = status;
  if (payMethod) where.payMethod = payMethod;
  if (subChannel) where.subChannel = subChannel;
  if (reviewStatus !== undefined) where.reviewStatus = reviewStatus;
  // campusId: 需要兼容订单和定金两种业务
  if (campusId) {
    where.OR = [
      { order: { campusId } },
      { deposit: { campusId } },
    ];
  }
  if (startDate || endDate) {
    where.createdAt = {
      ...(startDate && { gte: new Date(startDate) }),
      ...(endDate && { lte: new Date(endDate + "T23:59:59") }),
    };
  }

  const [data, total] = await Promise.all([
    prisma.payment.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        order: {
          select: {
            id: true,
            no: true,
            student: { select: { id: true, name: true } },
            campus: { select: { id: true, name: true } },
          },
        },
        deposit: {
          select: {
            id: true,
            amount: true,
            student: { select: { id: true, name: true } },
            campus: { select: { id: true, name: true } },
          },
        },
        app: { select: { id: true, name: true } },
        reviewer: { select: { id: true, nickname: true } },
        _count: { select: { refunds: true } },
      },
    }),
    prisma.payment.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

// ========== 线下支付 ==========

/** 提交线下支付凭证（Order.status 0→5） */
export async function createOfflinePayment(input: OfflinePaymentInput) {
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: input.orderId } });
    if (!order) throw new Error("订单不存在");
    // 仅"待支付"或"凭证被拒后回到 0"的订单允许重新提交凭证；审批已拒绝的订单不许付款
    assertOrderPayable(order);

    // 已有 Payment 处理：
    //   - status=10：已支付 → 拒绝
    //   - reviewStatus=1：待审核中 → 拒绝
    //   - 其他（status=30 已被拒 / status=0 待支付未提交凭证）→ 解绑 orderId 保留作审计孤儿
    //     不再 delete（保留历史凭证图与拒绝记录，便于财务追溯）
    const existing = await tx.payment.findUnique({ where: { orderId: input.orderId } });
    if (existing) {
      if (existing.status === 10) throw new Error("订单已支付");
      if (existing.reviewStatus === 1) throw new Error("已有待审核支付单，请等待审核");
      await tx.payment.update({
        where: { id: existing.id },
        data: { orderId: null },
      });
    }

    const payment = await tx.payment.create({
      data: {
        no: generatePaymentNo(),
        orderId: input.orderId,
        price: order.payPrice,
        status: 0, // 待财务审核通过后变为已支付
        payMethod: "offline",
        subChannel: input.subChannel,
        proofImages: input.proofImages,
        proofRemark: input.proofRemark,
        channelOrderNo: input.channelOrderNo,
        reviewStatus: 1, // 待审核
      },
    });

    // Order.status: 0 → 5（已支付待对账：客户已付款，财务待对账）
    await tx.order.update({
      where: { id: input.orderId },
      data: { status: 5 },
    });
    await tx.orderStatusLog.create({
      data: {
        orderId: input.orderId,
        fromStatus: 0,
        toStatus: 5,
        reasonCode: "voucher_submitted",
        reason: `提交线下凭证（${input.subChannel}）`,
        metadata: { paymentId: payment.id, payMethod: "offline", subChannel: input.subChannel },
      },
    });

    return payment;
  });
}

/** 提交定金线下支付凭证 */
export async function createOfflineDepositPayment(input: OfflineDepositPaymentInput) {
  return prisma.$transaction(async (tx) => {
    const deposit = await tx.deposit.findUnique({ where: { id: input.depositId } });
    if (!deposit) throw new Error("定金记录不存在");
    if (deposit.status !== 0) throw new Error("该定金已支付或已使用");

    // 已有 Payment 处理：解绑 depositId 保留作审计孤儿（与 createOfflinePayment 一致）
    const existing = await tx.payment.findUnique({ where: { depositId: input.depositId } });
    if (existing) {
      if (existing.status === 10) throw new Error("该定金已支付");
      if (existing.reviewStatus === 1) throw new Error("已有待审核支付单，请等待审核");
      await tx.payment.update({
        where: { id: existing.id },
        data: { depositId: null },
      });
    }

    return tx.payment.create({
      data: {
        no: generatePaymentNo("D"),
        bizType: "deposit",
        depositId: input.depositId,
        price: deposit.amount,
        status: 0,
        payMethod: "offline",
        subChannel: input.subChannel,
        proofImages: input.proofImages,
        proofRemark: input.proofRemark,
        channelOrderNo: input.channelOrderNo,
        reviewStatus: 1, // 待审核
      },
    });
  });
}

/**
 * 财务对账（offline 凭证 / wechat / alipay 都走这个入口）
 *
 * - approve（通过）：所有 payMethod 通用
 *   - offline: Payment.status 0→10 + reviewStatus 1→2；Order.status 5→10
 *   - wechat/alipay: Payment.status 维持 10 + reviewStatus 1→2；Order.status 5→10
 * - reject（拒绝）：仅 offline 可用
 *   - Payment.status 0→30 + reviewStatus 1→3（**保留 orderId**，让财务列表仍能看到该被拒凭证）
 *   - Order.status 5→0（销售可重新提交凭证）
 *   - 销售下次提交新凭证时，由 createOfflinePayment 把旧 Payment 的 orderId 解绑（保留作审计孤儿）
 *   - 微信/支付宝路径请改用 markReconcileAnomaly（不能反悔渠道方已确认的收款）
 */
export async function reviewOfflinePayment(
  paymentId: string,
  input: ReviewPaymentInput,
  reviewerUserId: string
) {
  const transferActivationPdfIds: string[] = [];
  const result = await prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({ where: { id: paymentId } });
    if (!payment) throw new Error("支付单不存在");
    if (payment.reviewStatus !== 1) throw new Error("当前状态不允许审核");

    const isOffline = payment.payMethod === "offline";

    if (input.reviewStatus === 2) {
      // ===== 通过：三种支付方式通用 =====
      const updateData: Record<string, unknown> = {
        reviewStatus: 2,
        reviewerId: reviewerUserId,
        reviewComment: input.reviewComment,
        reviewTime: new Date(),
      };
      if (isOffline) {
        // offline 还需把 status=0 推到 10 + 补 successTime/channelCode
        updateData.status = 10;
        updateData.successTime = new Date();
        updateData.channelCode = `offline_${payment.subChannel}`;
      }
      await tx.payment.update({ where: { id: paymentId }, data: updateData });

      if (payment.bizType === "deposit" && payment.depositId) {
        // 定金对账通过 → 定金变为"可用"（offline 路径），微信/支付宝定金在回调时已置 status=1
        if (isOffline) {
          await tx.deposit.update({
            where: { id: payment.depositId },
            data: { status: 1 },
          });
        }
      } else if (payment.orderId) {
        // 订单对账通过 → 5→10（已对账），双通过检查
        const order = await tx.order.findUniqueOrThrow({ where: { id: payment.orderId } });
        if (
          (order.status === 5 || order.status === 0) &&
          (order.approvalStatus === 0 || order.approvalStatus === 2)
        ) {
          const fromStatus = order.status;
          await tx.order.update({
            where: { id: payment.orderId },
            data: {
              status: 10,
              payTime: order.payTime ?? new Date(),
            },
          });
          await tx.orderStatusLog.create({
            data: {
              orderId: payment.orderId,
              fromStatus,
              toStatus: 10,
              reasonCode: "reconcile_approve",
              reason: `财务对账通过（${payment.payMethod ?? "unknown"}）`,
              operatorId: reviewerUserId,
              metadata: {
                paymentId,
                payMethod: payment.payMethod,
                reviewComment: input.reviewComment,
              },
            },
          });
          // 课时生成幂等：订单创建时已生成，这里二次调用会因 existing>0 跳过
          await generateClassHoursForOrder(tx, payment.orderId, "payment", paymentId);
          // 转期补差订单对账通过 → 激活关联 PeriodTransfer（settle period + 合同作废重签）
          const pendingTransfers = await tx.periodTransfer.findMany({
            where: { upgradeOrderId: payment.orderId, status: "pending" },
            select: { id: true },
          });
          if (pendingTransfers.length > 0) {
            const r = await activatePendingTransfers(
              tx, pendingTransfers.map((t) => t.id), payment.orderId,
            );
            transferActivationPdfIds.push(...r.newAgreementIds);
          }
        }
      }
    } else {
      // ===== 拒绝 =====
      // 仅 offline 路径才能"作废凭证 + 退回订单到待支付"
      // 微信/支付宝路径必须用 markReconcileAnomaly（渠道方已确认收款，不能反悔）
      if (!isOffline) {
        throw new Error(
          "微信/支付宝支付不能拒绝（渠道方已确认收款），请改用「标记对账异常」"
        );
      }

      // 拒绝时保留 orderId：财务列表能看到这条"已关闭+对账异常"的 Payment
      // unique 冲突由下次销售提交新凭证时（createOfflinePayment 内）将旧 Payment 解绑解决
      await tx.payment.update({
        where: { id: paymentId },
        data: {
          status: 30, // 凭证作废 = Payment 关闭
          reviewStatus: 3,
          reviewerId: reviewerUserId,
          reviewComment: input.reviewComment,
          reviewTime: new Date(),
        },
      });

      if (payment.orderId && payment.bizType === "order") {
        // Order.status: 5→0（凭证作废，回到待支付）
        const order = await tx.order.findUnique({ where: { id: payment.orderId } });
        if (order && order.status === 5) {
          await tx.order.update({
            where: { id: payment.orderId },
            data: { status: 0, payTime: null },
          });
          await tx.orderStatusLog.create({
            data: {
              orderId: payment.orderId,
              fromStatus: 5,
              toStatus: 0,
              reasonCode: "voucher_voided",
              reason: `财务作废线下凭证：${input.reviewComment ?? "（无说明）"}`,
              operatorId: reviewerUserId,
              metadata: { paymentId, payMethod: "offline", reviewComment: input.reviewComment },
            },
          });
        }
      }
    }

    return { success: true };
  });

  // 事务外：fire-and-forget 触发新合同 PDF 生成（lessons #105：串行 + 1.5s 延迟）
  if (transferActivationPdfIds.length > 0) {
    triggerAgreementPdfGenerationAsync(transferActivationPdfIds);
  }
  return result;
}

/**
 * 标记对账异常（仅微信/支付宝路径用）
 *
 * 场景：渠道方说"收款成功"，但财务对账时发现公司银行账户没收到（极罕见）
 * 行为：
 *   - Payment.reviewStatus: 1→3（对账异常）
 *   - Order.status: 维持 5（不回退；钱在渠道方手里，需人工去和微信/支付宝平台撕）
 *   - 写 OrderStatusLog reasonCode="reconcile_anomaly"
 *   - 写 Outbox payment.reconcile_anomaly（财务工单 + 通知运营介入）
 */
export async function markReconcileAnomaly(
  paymentId: string,
  reviewerUserId: string,
  reviewComment: string
) {
  return prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({ where: { id: paymentId } });
    if (!payment) throw new Error("支付单不存在");
    if (payment.payMethod === "offline") {
      throw new Error("offline 凭证请改用「拒绝」按钮（会作废凭证并退回订单到待支付）");
    }
    if (payment.reviewStatus !== 1) throw new Error("当前状态不允许标记异常");

    await tx.payment.update({
      where: { id: paymentId },
      data: {
        reviewStatus: 3,
        reviewerId: reviewerUserId,
        reviewComment,
        reviewTime: new Date(),
      },
    });

    if (payment.orderId) {
      await tx.orderStatusLog.create({
        data: {
          orderId: payment.orderId,
          fromStatus: 5, // Order 维持 5
          toStatus: 5,
          reasonCode: "reconcile_anomaly",
          reason: `财务标记对账异常（${payment.payMethod}）：${reviewComment}`,
          operatorId: reviewerUserId,
          metadata: {
            paymentId,
            payMethod: payment.payMethod,
            channelOrderNo: payment.channelOrderNo,
            reviewComment,
          },
        },
      });
      await tx.outboxEvent.create({
        data: {
          topic: "payment.reconcile_anomaly",
          payload: {
            orderId: payment.orderId,
            paymentId,
            payMethod: payment.payMethod,
            channelOrderNo: payment.channelOrderNo,
            amount: payment.price,
            reviewerUserId,
            reviewComment,
            occurredAt: new Date().toISOString(),
          },
        },
      });
    }

    return { success: true };
  });
}

// ========== 微信支付（Native 扫码） ==========

/** 创建微信支付单，返回 code_url 供前端生成二维码 */
export async function createWechatPayment(orderId: string) {
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: { student: { select: { name: true } } },
    });
    if (!order) throw new Error("订单不存在");
    assertOrderPayable(order);

    // 检查是否已有支付单
    const existing = await tx.payment.findUnique({ where: { orderId } });
    if (existing) {
      if (existing.status === 10) throw new Error("订单已支付");
      if (existing.reviewStatus === 1) throw new Error("已有待审核支付单，请等待审核");

      // 复用旧微信支付单的条件：未过期 + 金额一致 + 已生成 codeUrl
      const isStale = existing.expireTime && existing.expireTime < new Date();
      const priceChanged = existing.price !== order.payPrice;
      const canReuse =
        existing.payMethod === "wechat" &&
        existing.status === 0 &&
        !!existing.channelOrderNo &&
        !isStale &&
        !priceChanged;
      if (canReuse) {
        return { paymentId: existing.id, codeUrl: existing.channelOrderNo as string };
      }
      // 失效（过期/金额变更/支付方式不同/无 codeUrl）：关闭微信侧 + 旧支付单作审计保留
      if (existing.payMethod === "wechat" && existing.no) {
        try { await closeWechatOrder(existing.no); } catch (e) {
          console.warn("[wechat] 关闭旧订单失败（已忽略）:", e);
        }
      }
      // 旧 Payment 改 status=30 + orderId=null（保留审计字段；orderId 为空避免 1:1 unique 冲突）
      await tx.payment.update({
        where: { id: existing.id },
        data: { status: 30, orderId: null },
      });
    }

    const paymentNo = generatePaymentNo();
    // payPrice 在 DB 即"分"，微信支付 v3 也期望"分"，直接传不要再乘 100
    const totalFen = order.payPrice;

    // 调用微信支付 Native 下单接口
    const codeUrl = await createNativeOrder({
      outTradeNo: paymentNo,
      description: `本乐戏剧-${order.student.name}课程费`,
      totalAmount: totalFen,
      attach: orderId,
    });

    // 创建支付单，channelOrderNo 暂存 codeUrl（微信回调后会更新为 transaction_id）
    const payment = await tx.payment.create({
      data: {
        no: paymentNo,
        orderId,
        price: order.payPrice,
        status: 0,
        payMethod: "wechat",
        channelOrderNo: codeUrl, // 暂存 code_url，回调时更新为微信交易号
        expireTime: new Date(Date.now() + 30 * 60 * 1000),
      },
    });

    return { paymentId: payment.id, codeUrl };
  });
}

/** 定金微信支付 — 创建微信支付单 */
export async function createWechatDepositPayment(depositId: string) {
  return prisma.$transaction(async (tx) => {
    const deposit = await tx.deposit.findUnique({
      where: { id: depositId },
      include: { student: { select: { name: true } } },
    });
    if (!deposit) throw new Error("定金记录不存在");
    if (deposit.status !== 0) throw new Error("该定金已支付或已使用");

    // 检查已有支付单
    const existing = await tx.payment.findUnique({ where: { depositId } });
    if (existing) {
      if (existing.status === 10) throw new Error("该定金已支付");
      if (existing.reviewStatus === 1) throw new Error("已有待审核支付单，请等待审核");

      const isStale = existing.expireTime && existing.expireTime < new Date();
      const priceChanged = existing.price !== deposit.amount;
      const canReuse =
        existing.payMethod === "wechat" &&
        existing.status === 0 &&
        !!existing.channelOrderNo &&
        !isStale &&
        !priceChanged;
      if (canReuse) {
        return { paymentId: existing.id, codeUrl: existing.channelOrderNo as string };
      }
      if (existing.payMethod === "wechat" && existing.no) {
        try { await closeWechatOrder(existing.no); } catch (e) {
          console.warn("[wechat] 关闭旧订单失败（已忽略）:", e);
        }
      }
      // 旧 Payment 改 status=30 + depositId=null（保留审计；清 unique 字段避免冲突）
      await tx.payment.update({
        where: { id: existing.id },
        data: { status: 30, depositId: null },
      });
    }

    const paymentNo = generatePaymentNo("D");
    // deposit.amount 在 DB 即"分"，微信支付 v3 期望"分"，直接传
    const totalFen = deposit.amount;

    const codeUrl = await createNativeOrder({
      outTradeNo: paymentNo,
      description: `本乐戏剧-${deposit.student.name}定金`,
      totalAmount: totalFen,
      attach: depositId,
    });

    const payment = await tx.payment.create({
      data: {
        no: paymentNo,
        bizType: "deposit",
        depositId,
        price: deposit.amount,
        status: 0,
        payMethod: "wechat",
        channelOrderNo: codeUrl,
        expireTime: new Date(Date.now() + 30 * 60 * 1000),
      },
    });

    return { paymentId: payment.id, codeUrl };
  });
}

// ========== 支付宝当面付 ==========

/** 订单支付宝支付 — 创建当面付预下单，返回二维码 */
export async function createAlipayPayment(orderId: string) {
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: { student: { select: { name: true } } },
    });
    if (!order) throw new Error("订单不存在");
    assertOrderPayable(order);

    // 检查已有支付单
    const existing = await tx.payment.findUnique({ where: { orderId } });
    if (existing) {
      if (existing.status === 10) throw new Error("订单已支付");
      // 已有支付宝待支付单且有二维码 → 直接返回
      if (existing.payMethod === "alipay" && existing.status === 0 && existing.channelOrderNo) {
        return { paymentId: existing.id, codeUrl: existing.channelOrderNo };
      }
      // 旧的失效支付单：保留审计 + 清空 orderId 释放 unique 约束
      if (existing.reviewStatus !== 1) {
        await tx.payment.update({
          where: { id: existing.id },
          data: { status: 30, orderId: null },
        });
      } else {
        throw new Error("已有待审核支付单，请等待审核");
      }
    }

    const paymentNo = generatePaymentNo("A");
    const amountYuan = fenToYuan(order.payPrice);

    // 调用支付宝当面付预创建
    const qrCode = await createPrecreateOrder({
      outTradeNo: paymentNo,
      subject: `本乐戏剧-${order.student.name}课程费`,
      totalAmount: amountYuan,
    });

    const payment = await tx.payment.create({
      data: {
        no: paymentNo,
        orderId,
        price: order.payPrice,
        status: 0,
        payMethod: "alipay",
        channelOrderNo: qrCode, // 暂存二维码内容，回调时更新为支付宝交易号
        expireTime: new Date(Date.now() + 30 * 60 * 1000),
      },
    });

    return { paymentId: payment.id, codeUrl: qrCode };
  });
}

/** 定金支付宝支付 — 创建当面付预下单 */
export async function createAlipayDepositPayment(depositId: string) {
  return prisma.$transaction(async (tx) => {
    const deposit = await tx.deposit.findUnique({
      where: { id: depositId },
      include: { student: { select: { name: true } } },
    });
    if (!deposit) throw new Error("定金记录不存在");
    if (deposit.status !== 0) throw new Error("该定金已支付或已使用");

    const existing = await tx.payment.findUnique({ where: { depositId } });
    if (existing) {
      if (existing.status === 10) throw new Error("该定金已支付");
      if (existing.payMethod === "alipay" && existing.status === 0 && existing.channelOrderNo) {
        return { paymentId: existing.id, codeUrl: existing.channelOrderNo };
      }
      if (existing.reviewStatus !== 1) {
        await tx.payment.update({
          where: { id: existing.id },
          data: { status: 30, depositId: null },
        });
      } else {
        throw new Error("已有待审核支付单，请等待审核");
      }
    }

    const paymentNo = generatePaymentNo("D");
    const amountYuan = fenToYuan(deposit.amount);

    const qrCode = await createPrecreateOrder({
      outTradeNo: paymentNo,
      subject: `本乐戏剧-${deposit.student.name}定金`,
      totalAmount: amountYuan,
    });

    const payment = await tx.payment.create({
      data: {
        no: paymentNo,
        bizType: "deposit",
        depositId,
        price: deposit.amount,
        status: 0,
        payMethod: "alipay",
        channelOrderNo: qrCode,
        expireTime: new Date(Date.now() + 30 * 60 * 1000),
      },
    });

    return { paymentId: payment.id, codeUrl: qrCode };
  });
}

/** 处理支付宝异步通知回调（幂等 + 已取消订单防复活） */
export async function handleAlipayNotify(notifyData: AlipayNotifyData) {
  const { out_trade_no, trade_no, trade_status, gmt_payment } = notifyData;

  if (trade_status !== "TRADE_SUCCESS" && trade_status !== "TRADE_FINISHED") {
    console.log(`[支付宝回调] 非成功状态: ${trade_status} (${out_trade_no})`);
    return;
  }

  return prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findFirst({ where: { no: out_trade_no } });
    if (!payment) {
      console.error(`[支付宝回调] 找不到支付单: ${out_trade_no}`);
      throw new Error("支付单不存在");
    }

    // 幂等：已支付则跳过
    if (payment.status === 10) {
      console.log(`[支付宝回调] 支付单已处理，跳过: ${out_trade_no}`);
      return;
    }

    // 防御：取消后晚到的回调（订单已 status=30），不复活订单
    if (payment.orderId) {
      const order = await tx.order.findUnique({ where: { id: payment.orderId } });
      if (order?.status === 30) {
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            status: 20, // 已退款（待财务介入）
            channelCode: "alipay_precreate",
            channelOrderNo: trade_no,
            successTime: gmt_payment ? new Date(gmt_payment) : new Date(),
          },
        });
        await tx.orderStatusLog.create({
          data: {
            orderId: payment.orderId,
            fromStatus: 30,
            toStatus: 30,
            reasonCode: "delayed_callback_after_cancel",
            reason: `支付宝回调到达但订单已取消（trade_no=${trade_no}），需财务介入退款`,
            metadata: { paymentId: payment.id, payMethod: "alipay", channelOrderNo: trade_no },
          },
        });
        await tx.outboxEvent.create({
          data: {
            topic: "payment.callback_after_cancel",
            payload: {
              orderId: payment.orderId,
              paymentId: payment.id,
              payMethod: "alipay",
              channelOrderNo: trade_no,
              amount: payment.price,
              occurredAt: new Date().toISOString(),
            },
          },
        });
        console.warn(`[支付宝回调] 订单已取消，标记 Payment.status=20 + 通知财务: ${out_trade_no}`);
        return;
      }
    }

    // 正常路径：Payment.status=10 + reviewStatus=1（待对账）
    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: 10,
        reviewStatus: 1, // 已收款，财务对账中（T+1 结算到银行）
        channelCode: "alipay_precreate",
        channelOrderNo: trade_no,
        successTime: gmt_payment ? new Date(gmt_payment) : new Date(),
      },
    });

    if (payment.bizType === "deposit" && payment.depositId) {
      // 定金不走 Order 状态机，直接置为可用
      await tx.deposit.update({
        where: { id: payment.depositId },
        data: { status: 1 },
      });
    } else if (payment.orderId) {
      // 三路径统一（lesson #112）：钱已到渠道方 → Order 0→5，不查 approvalStatus
      // 待审批中订单也允许推到 5；审批通过后由 approveOrder 推 5→10；审批被拒走 rejectOrder「已收款」分支
      const order = await tx.order.findUniqueOrThrow({ where: { id: payment.orderId } });
      if (order.status === 0) {
        await tx.order.update({
          where: { id: payment.orderId },
          data: { status: 5, payTime: new Date() },
        });
        await tx.orderStatusLog.create({
          data: {
            orderId: payment.orderId,
            fromStatus: 0,
            toStatus: 5,
            reasonCode: "alipay_paid",
            reason: `支付宝扫码支付成功（trade_no=${trade_no}）`,
            metadata: { paymentId: payment.id, payMethod: "alipay", channelOrderNo: trade_no },
          },
        });
        await generateClassHoursForOrder(tx, payment.orderId, "payment", payment.id);
      }
    }

    console.log(`[支付宝回调] 处理成功: ${out_trade_no} → ${trade_no}`);
  });
}

/** 处理微信支付回调（幂等 + 已取消订单防复活） */
export async function handleWechatNotify(notifyData: DecryptedPaymentNotify) {
  const { out_trade_no, transaction_id, trade_state, success_time } = notifyData;

  if (trade_state !== "SUCCESS") {
    console.log(`[微信支付回调] 非成功状态: ${trade_state} (${out_trade_no})`);
    return;
  }

  return prisma.$transaction(async (tx) => {
    // 根据商户订单号查找支付单
    const payment = await tx.payment.findFirst({
      where: { no: out_trade_no },
    });

    if (!payment) {
      console.error(`[微信支付回调] 找不到支付单: ${out_trade_no}`);
      throw new Error("支付单不存在");
    }

    // 幂等：已支付则跳过
    if (payment.status === 10) {
      console.log(`[微信支付回调] 支付单已处理，跳过: ${out_trade_no}`);
      return;
    }

    // 防御：取消后晚到的回调（订单已 status=30），不复活订单
    if (payment.orderId) {
      const order = await tx.order.findUnique({ where: { id: payment.orderId } });
      if (order?.status === 30) {
        await tx.payment.update({
          where: { id: payment.id },
          data: {
            status: 20, // 已退款（待财务介入）
            channelCode: "wechat_native",
            channelOrderNo: transaction_id,
            successTime: success_time ? new Date(success_time) : new Date(),
          },
        });
        await tx.orderStatusLog.create({
          data: {
            orderId: payment.orderId,
            fromStatus: 30,
            toStatus: 30,
            reasonCode: "delayed_callback_after_cancel",
            reason: `微信回调到达但订单已取消（transaction_id=${transaction_id}），需财务介入退款`,
            metadata: { paymentId: payment.id, payMethod: "wechat", channelOrderNo: transaction_id },
          },
        });
        await tx.outboxEvent.create({
          data: {
            topic: "payment.callback_after_cancel",
            payload: {
              orderId: payment.orderId,
              paymentId: payment.id,
              payMethod: "wechat",
              channelOrderNo: transaction_id,
              amount: payment.price,
              occurredAt: new Date().toISOString(),
            },
          },
        });
        console.warn(`[微信支付回调] 订单已取消，标记 Payment.status=20 + 通知财务: ${out_trade_no}`);
        return;
      }
    }

    // 正常路径：Payment.status=10 + reviewStatus=1（待对账）
    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: 10,
        reviewStatus: 1, // 已收款，财务对账中（T+1 结算到银行）
        channelCode: "wechat_native",
        channelOrderNo: transaction_id,
        successTime: success_time ? new Date(success_time) : new Date(),
      },
    });

    if (payment.bizType === "deposit" && payment.depositId) {
      // 定金不走 Order 状态机，直接置为可用
      await tx.deposit.update({
        where: { id: payment.depositId },
        data: { status: 1 },
      });
    } else if (payment.orderId) {
      // 三路径统一（lesson #112）：钱已到渠道方 → Order 0→5，不查 approvalStatus
      // 待审批中订单也允许推到 5；审批通过后由 approveOrder 推 5→10；审批被拒走 rejectOrder「已收款」分支
      const order = await tx.order.findUniqueOrThrow({ where: { id: payment.orderId } });
      if (order.status === 0) {
        await tx.order.update({
          where: { id: payment.orderId },
          data: { status: 5, payTime: new Date() },
        });
        await tx.orderStatusLog.create({
          data: {
            orderId: payment.orderId,
            fromStatus: 0,
            toStatus: 5,
            reasonCode: "wechat_paid",
            reason: `微信扫码支付成功（transaction_id=${transaction_id}）`,
            metadata: { paymentId: payment.id, payMethod: "wechat", channelOrderNo: transaction_id },
          },
        });
        await generateClassHoursForOrder(tx, payment.orderId, "payment", payment.id);
      }
    }

    console.log(`[微信支付回调] 处理成功: ${out_trade_no} → ${transaction_id}`);
  });
}

/** 查询单个支付单状态（用于前端轮询） */
export async function getPaymentStatus(paymentId: string) {
  const payment = await prisma.payment.findUnique({
    where: { id: paymentId },
    select: { id: true, status: true, successTime: true },
  });
  if (!payment) throw new Error("支付单不存在");
  return payment;
}

// ========== 模拟支付 ==========

/** 模拟支付成功回调（开发用，对齐微信/支付宝路径：→ status=5） */
export async function simulatePaymentSuccess(paymentId: string) {
  return prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({ where: { id: paymentId } });
    if (!payment) throw new Error("支付单不存在");
    if (payment.status !== 0) throw new Error("支付单状态不允许");

    // 用户主动触发的"模拟支付"——审批已拒绝的订单不允许（与 createXxxPayment 入口一致）
    if (payment.orderId) {
      const order = await tx.order.findUnique({
        where: { id: payment.orderId },
        select: { status: true, approvalStatus: true },
      });
      if (order && order.approvalStatus === 3) {
        throw new Error("订单审批已被拒绝，请通过「编辑重提交」修改优惠后再支付，或直接取消订单");
      }
    }

    const mockTradeNo = `MOCK_${Date.now()}`;

    // 防御：取消后晚到回调
    if (payment.orderId) {
      const order = await tx.order.findUnique({ where: { id: payment.orderId } });
      if (order?.status === 30) {
        await tx.payment.update({
          where: { id: paymentId },
          data: {
            status: 20,
            successTime: new Date(),
            channelCode: "mock",
            channelOrderNo: mockTradeNo,
          },
        });
        await tx.orderStatusLog.create({
          data: {
            orderId: payment.orderId,
            fromStatus: 30,
            toStatus: 30,
            reasonCode: "delayed_callback_after_cancel",
            reason: `模拟支付到达但订单已取消（${mockTradeNo}）`,
            metadata: { paymentId: payment.id, payMethod: "mock", channelOrderNo: mockTradeNo },
          },
        });
        return { success: true };
      }
    }

    // 正常：Payment.status=10 + reviewStatus=1
    await tx.payment.update({
      where: { id: paymentId },
      data: {
        status: 10,
        reviewStatus: 1,
        successTime: new Date(),
        channelCode: "mock",
        channelOrderNo: mockTradeNo,
      },
    });

    if (payment.bizType === "deposit" && payment.depositId) {
      await tx.deposit.update({
        where: { id: payment.depositId },
        data: { status: 1 },
      });
    } else if (payment.orderId) {
      // 三路径统一（lesson #112）：钱已到渠道方 → Order 0→5，不查 approvalStatus
      const order = await tx.order.findUniqueOrThrow({ where: { id: payment.orderId } });
      if (order.status === 0) {
        await tx.order.update({
          where: { id: payment.orderId },
          data: { status: 5, payTime: new Date() },
        });
        await tx.orderStatusLog.create({
          data: {
            orderId: payment.orderId,
            fromStatus: 0,
            toStatus: 5,
            reasonCode: "mock_paid",
            reason: `模拟支付成功（${mockTradeNo}）`,
            metadata: { paymentId: payment.id, payMethod: "mock", channelOrderNo: mockTradeNo },
          },
        });
        await generateClassHoursForOrder(tx, payment.orderId, "payment", payment.id);
      }
    }

    return { success: true };
  });
}
