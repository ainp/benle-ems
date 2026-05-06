import { prisma } from "@/lib/prisma";
import type { PaymentQueryInput, OfflinePaymentInput, OfflineDepositPaymentInput, ReviewPaymentInput } from "@/schemas/finance";
import { generateClassHoursForOrder } from "./class-hour-generator";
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

// ========== 支付单 ==========

/** 为订单创建支付单 */
export async function createPaymentForOrder(orderId: string) {
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) throw new Error("订单不存在");
  if (order.status !== 0) throw new Error("订单状态不允许创建支付");
  // 审批不阻塞支付创建（审批与支付并行）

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
        _count: { select: { refunds: true } },
      },
    }),
    prisma.payment.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

// ========== 线下支付 ==========

/** 提交线下支付凭证 */
export async function createOfflinePayment(input: OfflinePaymentInput) {
  return prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: input.orderId } });
    if (!order) throw new Error("订单不存在");
    if (order.status !== 0) throw new Error("订单状态不允许支付");

    // 如果已有待审核支付单，删除后重建（允许重新提交凭证）
    const existing = await tx.payment.findUnique({ where: { orderId: input.orderId } });
    if (existing) {
      if (existing.status === 10) throw new Error("订单已支付");
      // 只允许替换 待支付/审核被拒 的支付单
      if (existing.reviewStatus === 1) throw new Error("已有待审核支付单，请等待审核");
      await tx.payment.delete({ where: { id: existing.id } });
    }

    return tx.payment.create({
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
  });
}

/** 提交定金线下支付凭证 */
export async function createOfflineDepositPayment(input: OfflineDepositPaymentInput) {
  return prisma.$transaction(async (tx) => {
    const deposit = await tx.deposit.findUnique({ where: { id: input.depositId } });
    if (!deposit) throw new Error("定金记录不存在");
    if (deposit.status !== 0) throw new Error("该定金已支付或已使用");

    // 如果已有支付记录，检查状态
    const existing = await tx.payment.findUnique({ where: { depositId: input.depositId } });
    if (existing) {
      if (existing.status === 10) throw new Error("该定金已支付");
      if (existing.reviewStatus === 1) throw new Error("已有待审核支付单，请等待审核");
      // 允许替换被拒绝或待支付的支付单
      await tx.payment.delete({ where: { id: existing.id } });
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

/** 财务审核线下支付 */
export async function reviewOfflinePayment(
  paymentId: string,
  input: ReviewPaymentInput,
  reviewerUserId: string
) {
  return prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({ where: { id: paymentId } });
    if (!payment) throw new Error("支付单不存在");
    if (payment.payMethod !== "offline") throw new Error("非线下支付单，无法审核");
    if (payment.reviewStatus !== 1) throw new Error("当前状态不允许审核");

    if (input.reviewStatus === 2) {
      // 财务审核通过 → 更新支付单状态
      await tx.payment.update({
        where: { id: paymentId },
        data: {
          status: 10,
          reviewStatus: 2,
          reviewerId: reviewerUserId,
          reviewComment: input.reviewComment,
          reviewTime: new Date(),
          successTime: new Date(),
          channelCode: `offline_${payment.subChannel}`,
        },
      });

      if (payment.bizType === "deposit" && payment.depositId) {
        // 定金支付审核通过 → 定金变为"可用"
        await tx.deposit.update({
          where: { id: payment.depositId },
          data: { status: 1 },
        });
      } else if (payment.orderId) {
        // 订单支付审核通过 → 双通过检查
        const order = await tx.order.findUniqueOrThrow({ where: { id: payment.orderId } });
        if (order.approvalStatus === 0 || order.approvalStatus === 2) {
          await tx.order.update({
            where: { id: payment.orderId },
            data: { status: 10, payTime: new Date() },
          });
          await generateClassHoursForOrder(tx, payment.orderId, "payment", paymentId);
        }
      }
    } else {
      // 审核拒绝 → 仅更新审核状态，销售可重新提交凭证
      await tx.payment.update({
        where: { id: paymentId },
        data: {
          reviewStatus: 3,
          reviewerId: reviewerUserId,
          reviewComment: input.reviewComment,
          reviewTime: new Date(),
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
    if (order.status !== 0) throw new Error("订单状态不允许支付");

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
    if (order.status !== 0) throw new Error("订单状态不允许支付");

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

/** 处理支付宝异步通知回调（幂等） */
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

    // 幂等
    if (payment.status === 10) {
      console.log(`[支付宝回调] 支付单已处理，跳过: ${out_trade_no}`);
      return;
    }

    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: 10,
        channelCode: "alipay_precreate",
        channelOrderNo: trade_no,
        successTime: gmt_payment ? new Date(gmt_payment) : new Date(),
      },
    });

    // 根据 bizType 分支处理（与微信支付回调逻辑一致）
    if (payment.bizType === "deposit" && payment.depositId) {
      await tx.deposit.update({
        where: { id: payment.depositId },
        data: { status: 1 },
      });
    } else if (payment.orderId) {
      const order = await tx.order.findUniqueOrThrow({ where: { id: payment.orderId } });
      if (order.approvalStatus === 0 || order.approvalStatus === 2) {
        await tx.order.update({
          where: { id: payment.orderId },
          data: { status: 10, payTime: new Date() },
        });
        await generateClassHoursForOrder(tx, payment.orderId, "payment", payment.id);
      }
    }

    console.log(`[支付宝回调] 处理成功: ${out_trade_no} → ${trade_no}`);
  });
}

/** 处理微信支付回调（幂等） */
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

    // 更新支付单
    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: 10,
        channelCode: "wechat_native",
        channelOrderNo: transaction_id,
        successTime: success_time ? new Date(success_time) : new Date(),
      },
    });

    // 根据 bizType 分支处理
    if (payment.bizType === "deposit" && payment.depositId) {
      // 定金微信支付成功 → 定金变为"可用"
      await tx.deposit.update({
        where: { id: payment.depositId },
        data: { status: 1 },
      });
    } else if (payment.orderId) {
      // 订单微信支付 → 双通过检查
      const order = await tx.order.findUniqueOrThrow({ where: { id: payment.orderId } });
      if (order.approvalStatus === 0 || order.approvalStatus === 2) {
        await tx.order.update({
          where: { id: payment.orderId },
          data: { status: 10, payTime: new Date() },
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

/** 模拟支付成功回调（开发用） */
export async function simulatePaymentSuccess(paymentId: string) {
  return prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({ where: { id: paymentId } });
    if (!payment) throw new Error("支付单不存在");
    if (payment.status !== 0) throw new Error("支付单状态不允许");

    // 更新支付单
    await tx.payment.update({
      where: { id: paymentId },
      data: {
        status: 10,
        successTime: new Date(),
        channelCode: "mock",
        channelOrderNo: `MOCK_${Date.now()}`,
      },
    });

    // 根据 bizType 分支处理
    if (payment.bizType === "deposit" && payment.depositId) {
      await tx.deposit.update({
        where: { id: payment.depositId },
        data: { status: 1 },
      });
    } else if (payment.orderId) {
      const order = await tx.order.findUniqueOrThrow({ where: { id: payment.orderId } });
      if (order.approvalStatus === 0 || order.approvalStatus === 2) {
        await tx.order.update({
          where: { id: payment.orderId },
          data: { status: 10, payTime: new Date() },
        });
        await generateClassHoursForOrder(tx, payment.orderId, "payment", payment.id);
      }
    }

    return { success: true };
  });
}
