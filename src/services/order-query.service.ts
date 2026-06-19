import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
import type { UpdateOrderInput, OrderQueryInput, CancelOrderInput } from "@/schemas/order";
import type { CancelReasonCode } from "@/lib/order-cancel-reasons";
import { isPhase2EnabledForCampus } from "@/lib/feature-flags";
import { UNDO_CANCEL_WINDOW_MINUTES } from "@/lib/cancel-window";
import { withOrgScope, type OrgScopeInput } from "@/lib/org-scope";
import { upsertOrderDoc, deleteOrderDoc, fireSearchSync } from "./search.service";
import { getDualAccountRootCategoryIds, seasonToAccountType, type AccountType } from "@/lib/account-type";

// 注意：本文件不直接 import wechat-pay/alipay，避免被 cron / instrumentation 链路把
// Node 内置模块（crypto/fs）拉进 Edge candidate 导致 build 失败。
// "关闭三方支付通道" 由 API route handler 在 cancelOrder 之后调用 closePaymentChannels()
// （在 @/lib/payment-channels），cron 自身不调用（24h 超时单的渠道二维码已经自然过期）。
// 撤销窗口长度常量从 @/lib/cancel-window 引入（再 re-export 以保持 import 兼容）。
export { UNDO_CANCEL_WINDOW_MINUTES };

// ========== 订单查询 ==========

/** 查询订单列表 */
export async function queryOrders(input: OrderQueryInput, orgScope: OrgScopeInput) {
  const {
    campusId,
    studentId,
    status,
    approvalStatus,
    keyword,
    startDate,
    endDate,
    page,
    pageSize,
    sellerId,
  } = input;
  const skip = (page - 1) * pageSize;

  const baseWhere: Record<string, unknown> = { deletedAt: null };
  if (campusId) baseWhere.campusId = campusId;
  if (studentId) baseWhere.studentId = studentId;
  if (status !== undefined) baseWhere.status = status;
  if (approvalStatus !== undefined) baseWhere.approvalStatus = approvalStatus;
  if (sellerId) baseWhere.sellerId = sellerId;
  if (startDate || endDate) {
    baseWhere.createdAt = {
      ...(startDate && { gte: new Date(startDate) }),
      ...(endDate && { lte: new Date(endDate + "T23:59:59") }),
    };
  }
  if (keyword) {
    baseWhere.OR = [
      { no: { contains: keyword, mode: "insensitive" } },
      { student: { name: { contains: keyword, mode: "insensitive" } } },
    ];
  }
  const where = withOrgScope(baseWhere, orgScope);

  const [data, total] = await Promise.all([
    prisma.order.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: { createdAt: "desc" },
      include: {
        student: { select: { id: true, name: true } },
        campus: { select: { id: true, name: true } },
        seller: { select: { id: true, nickname: true, status: true, deletedAt: true, successor: { select: { id: true, nickname: true } } } },
        items: {
          select: {
            id: true,
            courseName: true,
            skuName: true,
            period: true,
            originalPrice: true,
            payPrice: true,
            periods: { select: { id: true, refundedAt: true } },
          },
        },
        payment: {
          select: {
            id: true, status: true, reviewStatus: true, payMethod: true,
            refunds: { select: { refundType: true, approvalStatus: true } },
          },
        },
        _count: { select: { agreements: true } },
      },
    }),
    prisma.order.count({ where }),
  ]);

  return { data, total, page, pageSize };
}

// ========== 订单详情 ==========

/** 获取订单详情 */
export async function getOrderById(id: string, orgScope: OrgScopeInput) {
  const order = await prisma.order.findFirst({
    where: withOrgScope({ id, deletedAt: null }, orgScope),
    include: {
      student: { select: { id: true, name: true, mobile: true } },
      campus: { select: { id: true, name: true } },
      seller: { select: { id: true, nickname: true, status: true, deletedAt: true, successor: { select: { id: true, nickname: true } } } },
      items: {
        include: {
          sku: { select: { isAnnualPlan: true, renewalDiscountPolicyId: true } },
          course: { select: { categoryId: true, category: { select: { parentId: true } } } },
          periods: {
            orderBy: { seqNo: "asc" },
            include: {
              textbookGoods: { select: { id: true, name: true } },
              class: { select: { id: true, no: true, name: true } },
            },
          },
        },
      },
      agreements: { orderBy: [{ sequenceNo: "asc" }, { createdAt: "asc" }] },
      discountLogs: { orderBy: { createdAt: "asc" } },
      orderDiscounts: {
        select: {
          id: true,
          discountPolicyId: true,
          discountAmount: true,
          discountPolicy: {
            select: { name: true, type: true, value: true, description: true },
          },
        },
      },
      approval: {
        include: {
          approverUser: { select: { id: true, nickname: true } },
        },
      },
      cancelledBy: { select: { id: true, nickname: true, username: true } },
      classHours: {
        select: {
          id: true,
          period: true,
          periodRemains: true,
          tuition: true,
          tuitionRemains: true,
          accountType: true,
        },
      },
      payment: {
        select: {
          id: true,
          no: true,
          status: true,
          payMethod: true,
          subChannel: true,
          reviewStatus: true,
          reviewComment: true,
          reviewer: { select: { id: true, nickname: true } },
          reviewTime: true,
          proofImages: true,
          successTime: true,
          refunds: { select: { refundType: true, approvalStatus: true } },
        },
      },
    },
  });
  if (!order) return null;

  // 附加：涉及本订单课时的退款记录（只读展示）
  const chIds = new Set(order.classHours.map((ch) => ch.id));
  const refundRows = chIds.size === 0 || !order.studentId
    ? []
    : await prisma.refund.findMany({
        where: { refundType: 1, studentId: order.studentId },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          no: true,
          refundPeriods: true,
          refundPrice: true,
          approvalStatus: true,
          createdAt: true,
          approvedAt: true,
          reason: true,
          plan: true,
          course: { select: { id: true, name: true } },
          operator: { select: { id: true, nickname: true } },
          approver: { select: { id: true, nickname: true } },
        },
      });

  // 过滤出本订单 ClassHour 被涉及的退款，并汇总每笔退款在本订单中的课时/金额
  type PlanItem = { classHourId: string; periods: number; unitPrice: number; amount: number };
  const orderRefunds = refundRows
    .map((r) => {
      const plan = (r.plan as unknown as PlanItem[] | null) ?? [];
      const hits = plan.filter((p) => chIds.has(p.classHourId));
      if (hits.length === 0) return null;
      const periodsInOrder = hits.reduce((s, p) => s + p.periods, 0);
      const amountInOrder = hits.reduce((s, p) => s + p.amount, 0);
      return {
        id: r.id,
        no: r.no,
        refundPeriods: r.refundPeriods,
        refundPrice: r.refundPrice,
        approvalStatus: r.approvalStatus,
        createdAt: r.createdAt,
        approvedAt: r.approvedAt,
        reason: r.reason,
        course: r.course,
        operator: r.operator,
        approver: r.approver,
        periodsInOrder,
        amountInOrder,
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  // 附加：取消审计日志（仅当订单已取消时）
  const cancelLog = order.cancelledAt
    ? await prisma.orderStatusLog.findFirst({
        where: { orderId: id, toStatus: 30 },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          fromStatus: true,
          reasonCode: true,
          reason: true,
          metadata: true,
          createdAt: true,
          operator: { select: { id: true, nickname: true, username: true } },
        },
      })
    : null;

  // 检查是否有进行中或已通过的整单退（mode=order）→ 详情页用来隐藏期级"退费"按钮 + "整单退费"按钮
  const orderRefundCandidates = order.studentId
    ? await prisma.refund.findMany({
        where: { studentId: order.studentId, refundType: 3, approvalStatus: { in: [0, 1] } },
        select: { id: true, plan: true, approvalStatus: true },
      })
    : [];
  const hasPendingOrderRefund = orderRefundCandidates.some((r) => {
    const plan = r.plan as unknown as { mode?: string; orderId?: string } | null;
    return plan?.mode === "order" && plan?.orderId === id;
  });

  // 该订单下「待审批的按期退费」涉及到的 OrderItemPeriod IDs（详情页期级按钮置灰用）
  const orderPeriodIds = new Set(order.items.flatMap((it) => it.periods.map((p) => p.id)));
  const pendingPeriodRefunds = order.payment?.id
    ? await prisma.refund.findMany({
        where: { paymentId: order.payment.id, refundType: 2, approvalStatus: 0 },
        select: { plan: true },
      })
    : [];
  const pendingPeriodRefundIds: string[] = [];
  for (const r of pendingPeriodRefunds) {
    const plan = r.plan as unknown as Array<{ orderItemPeriodId: string }> | null;
    if (!plan) continue;
    for (const p of plan) {
      if (orderPeriodIds.has(p.orderItemPeriodId)) {
        pendingPeriodRefundIds.push(p.orderItemPeriodId);
      }
    }
  }

  // 转期补差订单：fake item（无 courseId/skuId/goodsId）→ 反查关联 PeriodTransfer 找原订单
  const isTransferDiff = order.items.length > 0 && order.items.every((i) => !i.courseId && !i.skuId && !i.goodsId);
  let sourceTransfer: {
    id: string; status: string;
    fromSeason: string; fromSeasonYear: number;
    toSeason: string; toSeasonYear: number;
    priceDeltaCents: number | null;
    sourcePeriodId: string; sourcePeriodSeqNo: number;
    sourceOrderId: string; sourceOrderNo: string;
  } | null = null;
  if (isTransferDiff) {
    const t = await prisma.periodTransfer.findFirst({
      where: { upgradeOrderId: id },
      select: {
        id: true, status: true, fromSeason: true, fromSeasonYear: true,
        toSeason: true, toSeasonYear: true, priceDeltaCents: true,
        fromPeriod: {
          select: {
            id: true, seqNo: true,
            orderItem: { select: { order: { select: { id: true, no: true } } } },
          },
        },
      },
    });
    if (t) {
      sourceTransfer = {
        id: t.id, status: t.status,
        fromSeason: t.fromSeason, fromSeasonYear: t.fromSeasonYear,
        toSeason: t.toSeason, toSeasonYear: t.toSeasonYear,
        priceDeltaCents: t.priceDeltaCents,
        sourcePeriodId: t.fromPeriod.id, sourcePeriodSeqNo: t.fromPeriod.seqNo,
        sourceOrderId: t.fromPeriod.orderItem.order.id,
        sourceOrderNo: t.fromPeriod.orderItem.order.no,
      };
    }
  }

  // ===== 课时账户「账户池」口径（双账户范围）=====
  // 背景：旧系统对年课在排班激活时把课时挪到 order_id=NULL 的游离钱包、清零订单绑定钱包（迁移忠实复制），
  //   故订单绑定的 ClassHour 常是 0/0 占位、甚至缺失 —— 订单页若按 orderId 关系显示就会显示 0/无记录。
  //   但课时已正确归入 (studentId, rootCategoryId, accountType) 账户池（选班/排课/扣课时本就读此池，
  //   见 schedule-attendance.ts:63 / class-hour-balance.ts:143）。这里把订单页显示也对齐到账户池口径。
  // 锚点挂在【订单项的期】上（非订单绑定 ClassHour）—— 因 67.6% 的受影响单连 0/0 占位都没有。
  // 仅双账户范围（英文/中文戏剧）走账户池显示；范围外（历史/周边，accountType=null）保留 order.classHours 逐条。
  const dualRootIds = await getDualAccountRootCategoryIds(prisma);
  const acctGroups = new Map<string, { rootCategoryId: string; accountType: AccountType; orderPurchased: number }>();
  if (order.studentId) {
    for (const it of order.items) {
      const rootId = it.course ? (it.course.category?.parentId ?? it.course.categoryId) : null;
      if (!rootId || !dualRootIds.includes(rootId)) continue;
      for (const p of it.periods) {
        if (p.refundedAt) continue; // 已退期不计入「本单购买」
        const accountType = seasonToAccountType(p.season);
        const key = `${rootId}|${accountType}`;
        const g = acctGroups.get(key) ?? { rootCategoryId: rootId, accountType, orderPurchased: 0 };
        g.orderPurchased += p.periodHours ?? 0;
        acctGroups.set(key, g);
      }
    }
  }
  const accountPools = order.studentId
    ? await Promise.all(
        [...acctGroups.values()].map(async (g) => {
          const agg = await prisma.classHour.aggregate({
            // 组织作用域：与本文件 order.findFirst / 余额引擎(class-hour-balance applyOrgScope)一致，
            //   ClassHour 聚合必须套 orgScope，避免跨 org 课时被计入（加盟 RLS 多租户）。
            where: withOrgScope({
              studentId: order.studentId!,
              rootCategoryId: g.rootCategoryId,
              accountType: g.accountType,
              deprecated: false,
            }, orgScope),
            _sum: { period: true, periodRemains: true, tuitionRemains: true },
          });
          return {
            rootCategoryId: g.rootCategoryId,
            accountType: g.accountType,
            orderPurchased: g.orderPurchased,
            poolPeriod: agg._sum.period ?? 0,
            poolPeriodRemains: agg._sum.periodRemains ?? 0,
            poolTuitionRemains: agg._sum.tuitionRemains ?? 0,
          };
        }),
      )
    : [];

  return { ...order, refunds: orderRefunds, cancelLog, hasPendingOrderRefund, pendingPeriodRefundIds, sourceTransfer, accountPools };
}

// ========== 订单更新 ==========

/** 更新订单 */
export async function updateOrder(id: string, input: UpdateOrderInput, orgScope: OrgScopeInput) {
  const result = await prisma.order.updateMany({
    where: withOrgScope({ id }, orgScope),
    data: input,
  });
  if (result.count === 0) throw new Error("订单不存在");
  fireSearchSync("order:update", upsertOrderDoc(id));
  // 返回更新后的 record；带 orgScope 守卫保持语义一致（updateMany count>0 已确保可见性，这里二次确认）
  const order = await prisma.order.findFirst({ where: withOrgScope({ id }, orgScope) });
  if (!order) throw new Error("订单不存在");
  return order;
}

// ========== 订单取消 ==========

export interface CancelOrderContext {
  /** 操作人 userId；系统自动取消（payment_timeout/approval_rejected）传 null */
  operatorId: string | null;
  /**
   * 组织作用域。
   *
   * 业务入口（API route）必传，确保 cancelOrder 不会跨组织。
   * 系统自动取消路径（cron payment-expire / approval-rejected fallback）传 orgScopeAll:true 跳过过滤
   * —— 因为 cron 本身是系统级遍历，已根据 DB 状态精确选中目标 order，无需再二次校验。
   */
  orgScope: OrgScopeInput;
}

export type CancelOrderServiceInput = CancelOrderInput | {
  reasonCode: CancelReasonCode;
  reason: string;
};

/**
 * 取消订单
 *
 * 状态机守卫：
 * - status=30: 已取消不可重复
 * - status=10: 已对账（已支付），必须走退款
 * - status=5: 已支付待对账（钱可能在渠道方），按 payMethod 引导：
 *     offline → 财务页"作废凭证"（reviewOfflinePayment reject）让订单退回 0 后再取消
 *     wechat/alipay → 必须走退款流程（无法反悔渠道方收款）
 * - approvalStatus=1: 待审批中，等审批完成
 *
 * 课时守卫（status=0 取消时）：
 * - 任一 ClassHour 已被消耗（periodRemains < period）→ 拒绝（"请走退款"）
 * - 全部未消耗 → 回收 ClassHour + Ledger
 *
 * 三方支付通道：
 * - 事务成功后 best-effort 调 closeWechatOrder / closeAlipayOrder
 * - 失败仅 warn 不阻塞（DB 是 source of truth；新到的回调被防御逻辑挡住）
 *
 * 灰度（Phase 2 软冻结 vs Phase 1 硬释放）：保留原有逻辑
 */
export async function cancelOrder(
  id: string,
  input: CancelOrderServiceInput,
  ctx: CancelOrderContext,
) {
  const order = await prisma.order.findFirst({
    where: withOrgScope({ id }, ctx.orgScope),
    include: {
      student: { select: { name: true } },
      items: { select: { courseName: true }, take: 1 },
      payment: { select: { id: true, payMethod: true } },
    },
  });
  if (!order) throw new Error("订单不存在");
  if (order.status === 30) throw new Error("订单已取消，请勿重复操作");
  if (order.status === 40) throw new Error("订单已退费完成，无需取消");
  if (order.status === 10)
    throw new Error("已对账订单不能直接取消，请走退款流程");
  if (order.status === 5) {
    const pm = order.payment?.payMethod;
    if (pm === "offline") {
      throw new Error("订单凭证待对账，请到财务页将凭证「拒绝（作废）」后再取消");
    }
    if (pm === "wechat" || pm === "alipay") {
      throw new Error(`订单已通过${pm === "wechat" ? "微信" : "支付宝"}收款，无法直接取消，请走退款流程`);
    }
    throw new Error("订单已支付待对账，无法直接取消");
  }
  if (order.approvalStatus === 1)
    throw new Error("订单待审批中，请等待审批完成后再操作");

  // ===== 课时守卫 =====
  const classHours = await prisma.classHour.findMany({
    where: { orderId: id },
    select: { id: true, period: true, periodRemains: true },
  });
  const consumed = classHours.filter((ch) => ch.periodRemains < ch.period);
  if (consumed.length > 0) {
    throw new Error(
      `该订单已开始上课（${consumed.length} 节课时已消耗），请走退款流程而非取消`
    );
  }
  const recyclableClassHourIds = classHours.map((ch) => ch.id);

  // 灰度判断：Phase 2 开启 + 校区在白名单 → 走"软冻结+撤销窗口"模式
  // 否则走 Phase 1 老路径（立即真释放副作用）
  const usePhase2 = isPhase2EnabledForCampus(order.campusId);

  const result = await runScopedTx(async (tx) => {
    // 1) 收集副作用快照（id + 金额）—— 用于审计 metadata、前端取消提示、业务数据回滚
    const couponsToRelease = await tx.coupon.findMany({
      where: { orderId: id }, select: { id: true, discountPrice: true },
    });
    const promotionCodesToRelease = await tx.promotionCode.findMany({
      where: { orderId: id }, select: { id: true, discountPrice: true },
    });
    const depositsToRelease = await tx.deposit.findMany({
      where: { appliedOrderId: id, status: 2 }, select: { id: true, amount: true },
    });
    const paymentsToClose = await tx.payment.findMany({
      where: { orderId: id, status: 0 },
      select: { id: true, price: true, payMethod: true, no: true },
    });
    const sumAmount = (
      arr: { discountPrice?: number | null; amount?: number; price?: number }[],
      key: "discountPrice" | "amount" | "price",
    ) => arr.reduce((s, r) => s + ((r as Record<string, number | null | undefined>)[key] ?? 0), 0);
    const releasedCouponAmount = sumAmount(couponsToRelease, "discountPrice");
    const releasedPromotionCodeAmount = sumAmount(promotionCodesToRelease, "discountPrice");
    const releasedDepositAmount = sumAmount(depositsToRelease, "amount");
    const closedPaymentAmount = sumAmount(paymentsToClose, "price");
    const now = new Date();

    if (usePhase2) {
      // ===== Phase 2：软冻结模式 =====
      await tx.coupon.updateMany({
        where: { orderId: id },
        data: { pendingReleaseAt: now },
      });
      await tx.promotionCode.updateMany({
        where: { orderId: id },
        data: { pendingReleaseAt: now },
      });
      await tx.deposit.updateMany({
        where: { appliedOrderId: id, status: 2 },
        data: { pendingReleaseAt: now },
      });
      await tx.payment.updateMany({
        where: { orderId: id, status: 0 },
        data: { status: 30, pendingReleaseAt: now },
      });
    } else {
      // ===== Phase 1：硬释放模式 =====
      await tx.coupon.updateMany({
        where: { orderId: id },
        data: { status: 1, orderId: null, dealTime: null },
      });
      await tx.promotionCode.updateMany({
        where: { orderId: id },
        data: { status: 1, orderId: null, studentId: null, dealTime: null },
      });
      await tx.deposit.updateMany({
        where: { appliedOrderId: id, status: 2 },
        data: { status: 1, appliedOrderId: null, appliedAt: null },
      });
      await tx.payment.updateMany({
        where: { orderId: id, status: 0 },
        data: { status: 30 },
      });
    }

    // 2) 课时回收（status=0 取消时所有课时都未消耗 = 全可回收）
    let recycledCount = 0;
    if (recyclableClassHourIds.length > 0) {
      await tx.classHourLedger.deleteMany({
        where: { classHourId: { in: recyclableClassHourIds } },
      });
      const del = await tx.classHour.deleteMany({
        where: { id: { in: recyclableClassHourIds } },
      });
      recycledCount = del.count;
    }

    // 3) 更新订单状态 + 取消审计字段
    const updated = await tx.order.update({
      where: { id },
      data: {
        status: 30,
        cancelledAt: now,
        cancelReasonCode: input.reasonCode,
        cancelReason: input.reason,
        cancelledById: ctx.operatorId,
      },
    });

    // 4) 写审计日志（写失败会自动回滚整个事务，保证审计完整性）
    await tx.orderStatusLog.create({
      data: {
        orderId: id,
        fromStatus: order.status,
        toStatus: 30,
        reasonCode: input.reasonCode,
        reason: input.reason,
        operatorId: ctx.operatorId,
        metadata: {
          releasedCouponIds: couponsToRelease.map((c) => c.id),
          releasedPromotionCodeIds: promotionCodesToRelease.map((p) => p.id),
          releasedDepositIds: depositsToRelease.map((d) => d.id),
          closedPaymentIds: paymentsToClose.map((p) => p.id),
          recycledClassHourIds: recyclableClassHourIds,
          releasedCouponAmount,
          releasedPromotionCodeAmount,
          releasedDepositAmount,
          closedPaymentAmount,
          recycledClassHourCount: recycledCount,
          mode: usePhase2 ? "soft_freeze" : "hard_release",
        },
      },
    });

    // 5) 写 Outbox 事件
    await tx.outboxEvent.create({
      data: {
        topic: "order.cancelled",
        payload: {
          orderId: id,
          orderNo: order.no,
          studentId: order.studentId,
          studentName: order.student.name,
          firstCourseName: order.items[0]?.courseName ?? "课程",
          payPrice: order.payPrice,
          campusId: order.campusId,
          leadId: order.leadId,
          fromStatus: order.status,
          cancelledById: ctx.operatorId,
          reasonCode: input.reasonCode,
          reason: input.reason,
          releasedAmounts: {
            coupon: releasedCouponAmount,
            promotionCode: releasedPromotionCodeAmount,
            deposit: releasedDepositAmount,
            payment: closedPaymentAmount,
          },
          recycledClassHourCount: recycledCount,
          occurredAt: now.toISOString(),
        },
      },
    });

    return {
      updated,
      releasedAmounts: {
        coupon: releasedCouponAmount,
        promotionCode: releasedPromotionCodeAmount,
        deposit: releasedDepositAmount,
        payment: closedPaymentAmount,
      },
      recycledClassHourCount: recycledCount,
      thirdPartyPaymentsToClose: paymentsToClose
        .filter((p) => (p.payMethod === "wechat" || p.payMethod === "alipay") && p.no)
        .map((p) => ({ no: p.no, payMethod: p.payMethod as "wechat" | "alipay" })),
    };
  });

  fireSearchSync("order:cancel", upsertOrderDoc(id));
  return {
    ...result.updated,
    releasedAmounts: result.releasedAmounts,
    recycledClassHourCount: result.recycledClassHourCount,
    // API route 层在事务之后调 closePaymentChannels(thirdPartyPaymentsToClose)
    thirdPartyPaymentsToClose: result.thirdPartyPaymentsToClose,
  };
}

/** 查询订单取消审计记录（详情页"取消记录"区块用） */
export async function getOrderCancelLog(orderId: string) {
  return prisma.orderStatusLog.findFirst({
    where: { orderId, toStatus: 30 },
    orderBy: { createdAt: "desc" },
    include: {
      operator: { select: { id: true, nickname: true, username: true } },
    },
  });
}

// 撤销窗口长度常量已在文件顶部 import + re-export

/**
 * 撤销订单取消（Phase 2 软冻结模式专属）
 * - 仅在 cancelledAt + 15min 内允许
 * - 仅当 OrderStatusLog.metadata.mode === "soft_freeze" 才能撤销（硬释放模式无法回滚）
 * - 反向操作：清除 pendingReleaseAt + 恢复 Order.status + Payment.status=0
 * - 写一条新审计记录 reasonCode="undo"
 */
export async function undoCancelOrder(
  id: string,
  ctx: { operatorId: string; orgScope: OrgScopeInput },
) {
  const order = await prisma.order.findFirst({ where: withOrgScope({ id }, ctx.orgScope) });
  if (!order) throw new Error("订单不存在");
  if (order.status !== 30) throw new Error("订单未处于已取消状态");
  if (!order.cancelledAt) throw new Error("订单缺少取消时间戳，无法撤销");

  const elapsedMs = Date.now() - order.cancelledAt.getTime();
  if (elapsedMs > UNDO_CANCEL_WINDOW_MINUTES * 60 * 1000) {
    throw new Error(`已过撤销窗口（${UNDO_CANCEL_WINDOW_MINUTES} 分钟），无法恢复`);
  }

  // 取最近一条 toStatus=30 的审计记录
  const lastLog = await prisma.orderStatusLog.findFirst({
    where: { orderId: id, toStatus: 30 },
    orderBy: { createdAt: "desc" },
  });
  if (!lastLog) throw new Error("找不到取消审计记录");
  const md = lastLog.metadata as { mode?: string } | null;
  if (md?.mode !== "soft_freeze") {
    throw new Error("该订单使用硬释放模式取消，无法撤销（请重新创建订单）");
  }

  const restored = await runScopedTx(async (tx) => {
    // 1) 清除冻结标记（恢复优惠券/优惠码/定金的可用性）
    await tx.coupon.updateMany({
      where: { orderId: id, pendingReleaseAt: { not: null } },
      data: { pendingReleaseAt: null },
    });
    await tx.promotionCode.updateMany({
      where: { orderId: id, pendingReleaseAt: { not: null } },
      data: { pendingReleaseAt: null },
    });
    await tx.deposit.updateMany({
      where: { appliedOrderId: id, pendingReleaseAt: { not: null } },
      data: { pendingReleaseAt: null },
    });
    // 2) Payment 恢复 status=0（重新可支付）
    await tx.payment.updateMany({
      where: { orderId: id, status: 30, pendingReleaseAt: { not: null } },
      data: { status: 0, pendingReleaseAt: null },
    });
    // 3) 恢复订单状态
    const updated = await tx.order.update({
      where: { id },
      data: {
        status: lastLog.fromStatus,
        cancelledAt: null,
        cancelReasonCode: null,
        cancelReason: null,
        cancelledById: null,
      },
    });
    // 4) 写新审计：toStatus = fromStatus（即恢复目标状态），reasonCode="undo"
    await tx.orderStatusLog.create({
      data: {
        orderId: id,
        fromStatus: 30,
        toStatus: lastLog.fromStatus,
        reasonCode: "undo",
        reason: "撤销取消",
        operatorId: ctx.operatorId,
        metadata: { restoredFromLogId: lastLog.id },
      },
    });
    // 5) 通知（Outbox）：撤销也是一种值得通知的事件
    await tx.outboxEvent.create({
      data: {
        topic: "order.cancel.undone",
        payload: {
          orderId: id,
          orderNo: order.no,
          restoredToStatus: lastLog.fromStatus,
          operatorId: ctx.operatorId,
          occurredAt: new Date().toISOString(),
        },
      },
    });
    return updated;
  });
  fireSearchSync("order:undo-cancel", upsertOrderDoc(id));
  return restored;
}

// ========== 订单删除 ==========

/** 删除订单（软删除，仅允许取消状态） */
export async function deleteOrder(id: string, orgScope: OrgScopeInput) {
  const order = await prisma.order.findFirst({ where: withOrgScope({ id }, orgScope) });
  if (!order) throw new Error("订单不存在");
  if (order.status === 5 || order.status === 10 || order.status === 40) {
    throw new Error("已付款订单不允许删除（status=5 待对账 / 10 已对账 / 40 已退费）");
  }

  const result = await prisma.order.updateMany({
    where: withOrgScope({ id }, orgScope),
    data: { deletedAt: new Date() },
  });
  if (result.count === 0) throw new Error("订单不存在");
  fireSearchSync("order:delete", deleteOrderDoc(id));
  return { id, deletedAt: new Date() };
}
