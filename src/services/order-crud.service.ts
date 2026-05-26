import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
import type { CreateOrderInput, ResubmitOrderInput } from "@/schemas/order";
import { calculatePrice } from "./order-price.service";
import { createOrderApproval } from "./order-approval.service";
import { sendApprovalNotification } from "./wechat-notification.service";
import { activatePendingTransfers } from "./period-transfer.service";
import { autoJudgeOrderBusinessType } from "./discount-eligibility";
import { upsertOrderDoc, fireSearchSync } from "./search.service";
import { assertCampusOrgAccess, withOrgScope, type OrgScopeInput } from "@/lib/org-scope";

// ========== 订单号生成 ==========

/** 任一政策需要审批 → 整笔订单需要审批 */
async function anyPolicyNeedsApproval(policyIds: string[]): Promise<boolean> {
  if (policyIds.length === 0) return false;
  const count = await prisma.discountPolicy.count({
    where: { id: { in: policyIds }, needApproval: true },
  });
  return count > 0;
}

/** 生成唯一订单号：O + 年月日 + 6位序号 */
function generateOrderNo(): string {
  const d = new Date();
  const date = [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("");
  const seq = String(Math.floor(Math.random() * 999999)).padStart(6, "0");
  return `O${date}${seq}`;
}

// ========== 创建订单 ==========

/** 创建订单（事务：订单 + 订单项 + 优惠日志 + 课时记录 + Ledger） */
export async function createOrder(
  input: CreateOrderInput,
  ctx: { userId?: string; orgScope: OrgScopeInput },
) {
  // 入口防御：input.campusId 必须在 ctx 可见 organization 范围内
  await assertCampusOrgAccess(ctx.orgScope, input.campusId);

  // 自动判定业务类型（招新 / 续费） + 计算覆盖审计
  const { businessType: autoBusinessType } = await autoJudgeOrderBusinessType(
    input.studentId,
    input.items.map((i) => i.skuId),
  );
  const finalBusinessType: "new" | "renew" = input.businessType ?? autoBusinessType;
  const isOverride = input.businessType != null && input.businessType !== autoBusinessType;
  if (isOverride && (!input.businessTypeOverrideReason || input.businessTypeOverrideReason.trim().length < 10)) {
    throw new Error("手动覆盖订单业务类型必须填写覆盖原因（≥10 字）");
  }

  // 先计算价格（businessType 透传给政策可见性过滤）
  const priceResult = await calculatePrice({
    items: input.items,
    goodsItems: input.goodsItems,
    studentId: input.studentId,
    campusId: input.campusId,
    businessType: finalBusinessType,
    discountPolicyIds: input.discountPolicyIds,
    discountPolicyAmounts: input.discountPolicyAmounts,
    combinationId: input.combinationId,
    couponIds: input.couponIds,
    promotionCode: input.promotionCode,
    adjustPrice: input.adjustPrice,
    depositIds: input.depositIds,
  }, ctx.orgScope);

  const orderNo = generateOrderNo();
  const effectivePolicyIds = priceResult.discountPolicies.map((p) => p.policyId);
  const needApproval = await anyPolicyNeedsApproval(effectivePolicyIds);

  // 自动继承销售：如果没有指定 sellerId，从学生关联的线索中获取
  let sellerId = input.sellerId ?? null;
  if (!sellerId) {
    const lead = await prisma.lead.findFirst({
      where: { studentId: input.studentId, salesUserId: { not: null } },
      select: { salesUserId: true },
      orderBy: { createdAt: "desc" },
    });
    if (lead?.salesUserId) sellerId = lead.salesUserId;
  }

  const order = await runScopedTx(async (tx) => {
    // 1. 创建订单
    const order = await tx.order.create({
      data: {
        no: orderNo,
        studentId: input.studentId,
        campusId: input.campusId,
        leadId: input.leadId,
        sellerId,
        totalPrice: priceResult.totalPrice,
        discountPrice: priceResult.discountPrice,
        adjustPrice: priceResult.adjustPrice,
        depositPrice: priceResult.depositPrice,
        payPrice: priceResult.payPrice,
        remark: input.remark,
        status: 0, // 待支付
        approvalStatus: needApproval ? 1 : 0, // 1=待审批 0=不需审批
        // 业务类型 + 覆盖审计（自动判定 OR 手动覆盖）
        businessType: finalBusinessType,
        businessTypeOverride: isOverride,
        ...(isOverride ? {
          businessTypeOverrideById: ctx?.userId ?? null,
          businessTypeOverrideAt: new Date(),
          businessTypeOverrideReason: input.businessTypeOverrideReason ?? null,
        } : {}),
      },
    });

    // 2. 创建订单项（+ 期明细）
    for (const item of priceResult.items) {
      const oi = await tx.orderItem.create({
        data: {
          orderId: order.id,
          courseId: item.courseId,
          skuId: item.skuId,
          goodsId: item.goodsId,
          courseName: item.courseName,
          skuName: item.skuName,
          period: item.period,
          quantity: item.quantity,
          seasonTag: item.seasonTag,
          originalPrice: item.originalPrice,
          combinationPrice: item.combinationPrice,
          couponPrice: item.couponPrice,
          promotionCodePrice: item.promotionCodePrice,
          discountPolicyPrice: item.discountPolicyPrice,
          adjustPrice: item.adjustPrice,
          payPrice: item.payPrice,
        },
      });
      if (item.periods.length > 0) {
        await tx.orderItemPeriod.createMany({
          data: item.periods.map((p) => ({
            orderItemId: oi.id,
            seqNo: p.seqNo,
            season: p.season,
            seasonYear: p.seasonYear,
            periodHours: p.periodHours,
            tuitionOriginal: p.tuitionOriginal,
            tuitionDiscount: p.tuitionDiscount,
            tuition: p.tuition,
            textbookGoodsId: p.textbookGoodsId,
            textbookOriginalPrice: p.textbookOriginalPrice,
            textbookPaid: p.textbookPaid,
            classId: p.classId,
          })),
        });
      }
    }

    // 3. 记录优惠日志
    for (const log of priceResult.discountLogs) {
      await tx.discountLog.create({
        data: {
          orderId: order.id,
          ...log,
        },
      });
    }

    // 4. 创建优惠政策使用记录
    for (const entry of priceResult.discountPolicies) {
      await tx.orderDiscount.create({
        data: {
          orderId: order.id,
          discountPolicyId: entry.policyId,
          discountAmount: entry.discountAmount,
        },
      });
    }

    // 5. 标记优惠券已使用（旧版）
    if (input.couponIds && input.couponIds.length > 0) {
      await tx.coupon.updateMany({
        where: { id: { in: input.couponIds } },
        data: {
          status: 2,
          orderId: order.id,
          dealTime: new Date(),
        },
      });
    }

    // 6. 标记优惠码已使用（旧版）
    if (input.promotionCode) {
      await tx.promotionCode.updateMany({
        where: { code: input.promotionCode, status: 1 },
        data: {
          status: 2,
          orderId: order.id,
          studentId: input.studentId,
          dealTime: new Date(),
        },
      });
    }

    // 7. 抵扣定金
    if (
      input.depositIds &&
      input.depositIds.length > 0 &&
      priceResult.depositPrice > 0
    ) {
      await tx.deposit.updateMany({
        where: { id: { in: input.depositIds }, status: 1 },
        data: {
          status: 2,
          appliedOrderId: order.id,
          appliedAt: new Date(),
        },
      });
    }

    // 8. 课时入账时机：钱已到客户口袋后才入账（lessons #135）
    //    createOrder 阶段不再生成 ClassHour，避免「待支付订单课时已到账」的语义矛盾。
    //    入账由以下路径触发：
    //      - createOfflinePayment（提交线下凭证 → Order 0→5）
    //      - handleAlipayNotify / handleWechatNotify / simulatePaymentSuccess（渠道方确认 → Order 0→5）
    //      - approveOrder（审批通过且 Payment.reviewStatus=1 → Order 0→5）
    //      - reviewOfflinePayment approve（兜底，幂等）
    //    回退路径：reviewOfflinePayment reject（Order 5→0）回收未消耗的 ClassHour

    // 9. Phase 6：若携带 transferIds，激活对应 pending transfer（升档补差订单生效）
    if (input.transferIds && input.transferIds.length > 0) {
      await activatePendingTransfers(tx, input.transferIds, order.id);
    }

    return order;
  });

  // 事务外：创建审批记录（使用了优惠政策时）— 含价格引擎自动追加的续费政策
  if (needApproval && order) {
    const approval = await createOrderApproval(
      order.id,
      input.campusId,
      effectivePolicyIds,
    );
    // 异步推送审批通知到微信（不阻塞订单创建）
    if (approval?.approverUserId) {
      void sendApprovalNotification(order.id, approval.approverUserId);
    }
  }

  fireSearchSync("order:create", upsertOrderDoc(order.id));
  return order;
}

// ========== 审批拒绝后重新提交 ==========

/** 审批拒绝后修改优惠政策并重新提交审批 */
export async function resubmitOrder(orderId: string, input: ResubmitOrderInput, orgScope: OrgScopeInput) {
  // 1. 查询现有订单（含 items + periods 用于重算价格）
  const order = await prisma.order.findFirst({
    where: withOrgScope({ id: orderId }, orgScope),
    include: { items: { include: { periods: { orderBy: { seqNo: "asc" } } } } },
  });
  if (!order) throw new Error("订单不存在");
  if (order.status !== 0) throw new Error("仅待支付订单可重新提交");
  if (order.approvalStatus !== 3) throw new Error("仅审批被拒绝的订单可重新提交");

  // 2. 从现有订单项重建价格计算输入（含期明细）
  type SeasonCode = "spring" | "summer" | "autumn" | "winter";
  const courseItems = order.items
    .filter((i) => i.skuId)
    .map((i) => ({
      skuId: i.skuId!,
      quantity: i.quantity,
      periods: i.periods.map((p) => ({
        seqNo: p.seqNo,
        // rolling SKU 时 p.season=null，直接透传；seasonal SKU 保留 SeasonCode
        season: (p.season ?? null) as SeasonCode | null,
        seasonYear: p.seasonYear ?? null,
        classId: p.classId,
      })),
    }));
  const goodsItems = order.items
    .filter((i) => i.goodsId && !i.skuId)
    .map((i) => ({ goodsId: i.goodsId!, quantity: i.quantity }));

  // 3. 用新的优惠政策重新计算价格（带原订单 businessType，让续费政策自动追加生效）
  // resubmit 时 order 已通过 orgScope 校验，calculatePrice 内部 campus 查询无需再加守卫；
  // 仍传 orgScope 保证统一契约，越权调用根本到不了这里。
  const priceResult = await calculatePrice({
    items: courseItems,
    goodsItems,
    studentId: order.studentId,
    campusId: order.campusId,
    businessType: (order.businessType ?? "new") as "new" | "renew",
    discountPolicyIds: input.discountPolicyIds,
    discountPolicyAmounts: input.discountPolicyAmounts,
    adjustPrice: 0,
    depositIds: [],
  }, orgScope);

  // 4. 判断新政策是否需要审批（含自动追加的续费政策）
  const effectivePolicyIds = priceResult.discountPolicies.map((p) => p.policyId);
  const needApproval = await anyPolicyNeedsApproval(effectivePolicyIds);

  // 5. 事务：更新订单 + 订单项 + 替换 OrderDiscount/DiscountLog
  await runScopedTx(async (tx) => {
    // 更新订单价格和审批状态
    await tx.order.update({
      where: { id: orderId },
      data: {
        totalPrice: priceResult.totalPrice,
        discountPrice: priceResult.discountPrice,
        adjustPrice: priceResult.adjustPrice,
        depositPrice: priceResult.depositPrice,
        payPrice: priceResult.payPrice,
        remark: input.remark !== undefined ? input.remark : order.remark,
        approvalStatus: needApproval ? 1 : 0,
      },
    });

    // 更新订单项价格（按 skuId/goodsId 匹配），并重建期明细（保留 classId）
    for (const calcItem of priceResult.items) {
      const existingItem = order.items.find(
        (i) => (calcItem.skuId && i.skuId === calcItem.skuId) ||
               (calcItem.goodsId && !calcItem.skuId && i.goodsId === calcItem.goodsId)
      );
      if (existingItem) {
        await tx.orderItem.update({
          where: { id: existingItem.id },
          data: {
            originalPrice: calcItem.originalPrice,
            combinationPrice: calcItem.combinationPrice,
            couponPrice: calcItem.couponPrice,
            promotionCodePrice: calcItem.promotionCodePrice,
            discountPolicyPrice: calcItem.discountPolicyPrice,
            adjustPrice: calcItem.adjustPrice,
            payPrice: calcItem.payPrice,
          },
        });
        // 重算后替换期明细（原 classId 已通过 calcItem.periods 中的 classId 透传）
        if (calcItem.periods.length > 0) {
          await tx.orderItemPeriod.deleteMany({ where: { orderItemId: existingItem.id } });
          await tx.orderItemPeriod.createMany({
            data: calcItem.periods.map((p) => ({
              orderItemId: existingItem.id,
              seqNo: p.seqNo,
              season: p.season,
              seasonYear: p.seasonYear,
              periodHours: p.periodHours,
              tuitionOriginal: p.tuitionOriginal,
              tuitionDiscount: p.tuitionDiscount,
              tuition: p.tuition,
              textbookGoodsId: p.textbookGoodsId,
              textbookOriginalPrice: p.textbookOriginalPrice,
              textbookPaid: p.textbookPaid,
              classId: p.classId,
            })),
          });
        }
      }
    }

    // 删除旧的 OrderDiscount 记录并创建新的
    await tx.orderDiscount.deleteMany({ where: { orderId } });
    for (const entry of priceResult.discountPolicies) {
      await tx.orderDiscount.create({
        data: {
          orderId,
          discountPolicyId: entry.policyId,
          discountAmount: entry.discountAmount,
        },
      });
    }

    // 删除旧的 DiscountLog 记录并创建新的
    await tx.discountLog.deleteMany({ where: { orderId } });
    for (const log of priceResult.discountLogs) {
      await tx.discountLog.create({
        data: { orderId, ...log },
      });
    }

    // 删除旧的审批记录
    await tx.orderApproval.deleteMany({ where: { orderId } });
  });

  // 6. 事务外：创建新审批记录 + 推送通知
  if (needApproval) {
    const approval = await createOrderApproval(orderId, order.campusId, effectivePolicyIds);
    if (approval?.approverUserId) {
      void sendApprovalNotification(orderId, approval.approverUserId);
    }
  }

  fireSearchSync("order:resubmit", upsertOrderDoc(orderId));
  return { success: true, needApproval };
}
