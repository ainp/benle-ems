import { prisma } from "@/lib/prisma";
import { runScopedTx } from "@/lib/prisma-rls-context";
import { Prisma } from "@prisma/client";
import { withOrgScope, type OrgScopeInput } from "@/lib/org-scope";
import type { PaymentQueryInput, OfflinePaymentInput, OfflineDepositPaymentInput, ReviewPaymentInput } from "@/schemas/finance";
import { generateClassHoursForOrder, recycleUnconsumedClassHours } from "./class-hour-generator";
import { assertReconcileAnomalyState } from "@/lib/payment-state";
import { activatePendingTransfers, tryActivateTransfersForOrder } from "./period-transfer.service";
import { triggerAgreementPdfGenerationAsync } from "@/lib/period-transfer-helpers";
import { resolveRefundOrgIdInTx } from "@/lib/prisma-org-extension";
import { createNativeOrder, closeOrder as closeWechatOrder } from "@/lib/wechat-pay";
import type { DecryptedPaymentNotify } from "@/lib/wechat-pay";
import { createPrecreateOrder, fenToYuan } from "@/lib/alipay";
import type { AlipayNotifyData } from "@/lib/alipay";
import { buildPaymentNotifyUrl } from "@/lib/payment-merchant";
import { pickRotationAccount, accountHasCapacity, type RotationAccount, type AccountReceiptStats } from "@/lib/payment-rotation";
import { getRotationEnabled } from "./system-config.service";
import { recordInterEntitySettlement } from "@/lib/inter-entity-settlement";
import { generateRefundNo } from "./finance-refund.service";
import {
  upsertReconciliationDoc, upsertRefundDoc,
  fireSearchSync,
  fireRefundSync as fireRefund,
  fireReconciliationSync as fireReconciliation,
} from "./search.service";

// ========== 编号生成 ==========

function generatePaymentNo(prefix = "P"): string {
  const d = new Date();
  const date = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("");
  return `${prefix}${date}${String(Math.floor(Math.random() * 999999)).padStart(6, "0")}`;
}

// ========== 多商户收款账户选择器（P1） ==========

type ScopedTxClient = Parameters<Parameters<typeof runScopedTx>[0]>[0];

/** 选中收款账户的最小返回（与下单/落库链路对齐） */
type ResolvedPayee = { id: string; campusId: string; organizationId: string | null; credentialRef: string | null };
type ResolvePayeeOpts = { payeeAccountId?: string | null };

/**
 * P1 本校账户（退化路径）：取本校该渠道启用的收款账户，缺失即抛错（绝不静默跨收 / 回退全局）。
 * 在 runScopedTx 内调用 → merchant_accounts 受 RLS（本 org），campusId 进一步锁本校。
 */
async function resolveLocalAccount(tx: ScopedTxClient, campusId: string, channel: "wechat" | "alipay"): Promise<ResolvedPayee> {
  const acct = await tx.merchantAccount.findFirst({
    where: { campusId, channel, status: 1 },
    select: { id: true, campusId: true, organizationId: true, credentialRef: true },
    orderBy: { createdAt: "asc" },
  });
  if (!acct) {
    throw new Error(`该校区未配置${channel === "wechat" ? "微信" : "支付宝"}收款账户，请先在系统设置中配置收款账户`);
  }
  return acct;
}

/** 查池内各账户「实收在账」累计（status∈{5,10}），当月 + 当日，用于轮换削峰 + 限额。 */
async function loadAccountStats(tx: ScopedTxClient, accountIds: string[], now: Date): Promise<Map<string, AccountReceiptStats>> {
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const [monthly, daily] = await Promise.all([
    tx.payment.groupBy({ by: ["payeeAccountId"], where: { payeeAccountId: { in: accountIds }, status: { in: [5, 10] }, successTime: { gte: monthStart } }, _sum: { price: true } }),
    tx.payment.groupBy({ by: ["payeeAccountId"], where: { payeeAccountId: { in: accountIds }, status: { in: [5, 10] }, successTime: { gte: dayStart } }, _sum: { price: true } }),
  ]);
  const map = new Map<string, AccountReceiptStats>();
  for (const id of accountIds) map.set(id, { dailyCents: 0, monthlyCents: 0 });
  for (const r of monthly) if (r.payeeAccountId) map.get(r.payeeAccountId)!.monthlyCents = r._sum.price ?? 0;
  for (const r of daily) if (r.payeeAccountId) map.get(r.payeeAccountId)!.dailyCents = r._sum.price ?? 0;
  return map;
}

/**
 * P2 收款账户选择器（plan_payment_multi_merchant §13）：
 *  - 真实独立账户池 = 同 org + 同 channel + status=1 + credentialRef 非空（共享全局 NULL 账户不入池，账实一致铁律 §11.2）。
 *  - opts.payeeAccountId 人工指定覆盖（跨 org 红线守卫）。
 *  - 池 < 2 → 数据驱动退化回 P1 本校账户（payee=本校，不产生跨法人代收）。当前 prod 全 NULL 即走此路径，零假账。
 *  - 池 ≥ 2 → pickRotationAccount 均衡（本校优先自收 → 实收最低 + 限额削峰 + 权重）。
 */
export async function resolvePayeeAccount(tx: ScopedTxClient, campusId: string, channel: "wechat" | "alipay", amountCents: number, opts?: ResolvePayeeOpts): Promise<ResolvedPayee> {
  const campus = await tx.campus.findUnique({ where: { id: campusId }, select: { organizationId: true } });
  const orgId = campus?.organizationId ?? null;

  // 真实独立账户池（同 org + 同 channel + status=1 + credentialRef 非空，账实一致铁律 §11.2）
  const pool: RotationAccount[] = orgId
    ? await tx.merchantAccount.findMany({
        where: { organizationId: orgId, channel, status: 1, credentialRef: { not: null } },
        select: { id: true, campusId: true, organizationId: true, credentialRef: true, weight: true, dailyLimitCents: true, monthlyLimitCents: true },
      })
    : [];

  // P2-A 轮换人工开关（集团+渠道级，默认开）：关闭则视池为空 → 强制本校自收，
  // 并让人工指定一并失效（复用下方「不在池内」守卫，零特例分支，语义统一）。
  const rotationEnabled = orgId ? await getRotationEnabled(orgId, channel, tx) : false;
  const effectivePool = rotationEnabled ? pool : [];

  // 人工指定覆盖（最高优先级，但不可信任客户端：必须复核「来自真实候选池」）
  if (opts?.payeeAccountId) {
    const forced = await tx.merchantAccount.findFirst({
      where: { id: opts.payeeAccountId, channel, status: 1 },
      select: { id: true, campusId: true, organizationId: true, credentialRef: true },
    });
    if (!forced) throw new Error("指定的收款账户不存在或未启用");
    if (forced.organizationId !== orgId) throw new Error("不允许跨集团（Organization）指定收款账户");
    // 必须是真实候选池成员：池 ≥ 2（轮换真激活）且命中池（effectivePool 已过滤 credentialRef 非空 → 隐含真实独立账户）。
    // 否则前端选择器本不该出现该项；放行会让 payee 落到 NULL 共享全局账户上、产生不该有的跨实体清分。
    // 轮换开关关闭时 effectivePool 为空 → 这里必拒绝（人工指定不能绕过「轮换已关」）。
    const forcedPoolEntry = effectivePool.find((a) => a.id === forced.id);
    if (effectivePool.length < 2 || !forcedPoolEntry) {
      throw new Error("指定的收款账户不在可选收款账户池内（需为同集团真实独立账户，且存在 ≥2 个可轮换账户且轮换已开启）");
    }
    // 人工指定同样受限额硬约束（Codex stop-review：手动指定不得绕过本次金额限额校验）
    const forcedStats = await loadAccountStats(tx, [forced.id], new Date());
    const fStat = forcedStats.get(forced.id) ?? { dailyCents: 0, monthlyCents: 0 };
    if (!accountHasCapacity(forcedPoolEntry, fStat, amountCents)) {
      throw new Error("指定的收款账户已达收款限额，无法继续收款，请改用其他账户或支付方式");
    }
    return forced;
  }

  // 数据驱动退化：真实独立账户 < 2 或 轮换开关关闭 → 本校自收
  if (effectivePool.length < 2) {
    return resolveLocalAccount(tx, campusId, channel);
  }

  // 轮换均衡（把本次金额纳入限额判断）
  const stats = await loadAccountStats(tx, effectivePool.map((a) => a.id), new Date());
  const picked = pickRotationAccount(effectivePool, stats, { bookingCampusId: campusId, amountCents });
  // 全部触限额：明确失败，不得兜底退回本校账户继续收款（否则把限额失败变成无约束收款，Codex adversarial #high）。
  // 注意：本校自收账户也在 pool 内、同样受限额约束——限额是法人收款上限，自收/代收一视同仁。
  if (!picked) {
    throw new Error(`该渠道下所有收款账户均已达收款限额，无法继续收款，请改用其他支付方式或稍后再试`);
  }
  return { id: picked.id, campusId: picked.campusId, organizationId: picked.organizationId, credentialRef: picked.credentialRef };
}

/** 取某收款账户的 credentialRef（用于对旧支付单关单/退款时定位原商户）；账户不存在或 null 时返回 null（走全局）。 */
async function getPayeeCredentialRef(tx: ScopedTxClient, payeeAccountId: string | null): Promise<string | null> {
  if (!payeeAccountId) return null;
  const acct = await tx.merchantAccount.findUnique({ where: { id: payeeAccountId }, select: { credentialRef: true } });
  return acct?.credentialRef ?? null;
}

/** P2-A 下单人工指定收款账户的候选项（前端选择器用） */
export type PayeeCandidate = { id: string; name: string; campusId: string; campusName: string; isBookingCampus: boolean };

/**
 * P2-A 人工指定收款账户候选列表 = 真实独立账户池（同 org + 同 channel + status=1 + credentialRef 非空，账实一致铁律 §11.2）。
 * 仅当池 ≥ 2 才有「选择」意义；池 < 2 返回空数组（前端不展示选择器，等价 resolvePayeeAccount 的自动退化）。
 * 跑在 runScopedTx 内 → merchant_accounts/campus 受 RLS，加盟商只见本 org。
 */
export async function listPayeeAccountCandidates(
  campusId: string,
  channel: "wechat" | "alipay",
  orgScope: OrgScopeInput,
): Promise<PayeeCandidate[]> {
  return runScopedTx(async (tx) => {
    const campus = await tx.campus.findFirst({
      where: withOrgScope({ id: campusId }, orgScope),
      select: { organizationId: true },
    });
    if (!campus?.organizationId) return [];
    // P2-A 轮换开关关闭 → 无「选择」语义，前端不出选择器（与 resolvePayeeAccount 行为一致）
    if (!(await getRotationEnabled(campus.organizationId, channel, tx))) return [];
    const pool = await tx.merchantAccount.findMany({
      where: { organizationId: campus.organizationId, channel, status: 1, credentialRef: { not: null } },
      select: { id: true, name: true, campusId: true, campus: { select: { name: true } } },
      orderBy: { createdAt: "asc" },
    });
    if (pool.length < 2) return []; // 退化：无真实多账户，前端不出选择器
    return pool.map((a) => ({
      id: a.id,
      name: a.name,
      campusId: a.campusId,
      campusName: a.campus?.name ?? "",
      isBookingCampus: a.campusId === campusId,
    }));
  });
}

// P2-B 清分台账写入 helper 见 @/lib/inter-entity-settlement（已在顶部 import）

// 销售主动发起支付前的守卫：审批与支付并行（approvalStatus=1 允许付款），
// 但审批已明确拒绝（approvalStatus=3）的死单必须先「编辑重提交」或「取消订单」，不许再发起支付
function assertOrderPayable(order: { status: number; approvalStatus: number }) {
  if (order.status !== 0) throw new Error("订单状态不允许支付");
  if (order.approvalStatus === 3) {
    throw new Error("订单审批已被拒绝，请通过「编辑重提交」修改优惠后再支付，或直接取消订单");
  }
}

// ========== 支付单 ==========

/**
 * Payment 组合 org 过滤片段（M2.5 批 3）：
 * Payment.organizationId 直列优先；兼容历史 null 数据由 nested order/deposit 兜底。
 * 仅在列表/状态查询路径使用，入口写入路径请走 order/deposit 直接守卫（更明确）。
 */
function paymentScopeWhere(orgScope: OrgScopeInput): Record<string, unknown> {
  if (orgScope.orgScopeAll) return {};
  const orgIds = orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"];
  return {
    OR: [
      { organizationId: { in: orgIds } },
      { order: { organizationId: { in: orgIds } } },
      { deposit: { campus: { organizationId: { in: orgIds } } } },
    ],
  };
}

/** 为订单创建支付单（入口加 order org 守卫） */
export async function createPaymentForOrder(orderId: string, orgScope: OrgScopeInput) {
  const order = await prisma.order.findFirst({
    where: withOrgScope({ id: orderId }, orgScope),
  });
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
export async function queryPayments(input: PaymentQueryInput, orgScope: OrgScopeInput) {
  const { orderId, bizType, status, payMethod, subChannel, reviewStatus, startDate, endDate, campusId, page, pageSize } = input;
  const skip = (page - 1) * pageSize;

  const where: Record<string, unknown> = {};
  if (orderId) where.orderId = orderId;
  if (bizType) where.bizType = bizType;
  if (status !== undefined) where.status = status;
  if (payMethod) where.payMethod = payMethod;
  if (subChannel) where.subChannel = subChannel;
  if (reviewStatus !== undefined) where.reviewStatus = reviewStatus;
  // campusId: 需要兼容订单和定金两种业务（与 org 过滤合并到 AND 数组中避免 OR 重叠）
  const ands: Array<Record<string, unknown>> = [];
  if (campusId) {
    ands.push({ OR: [{ order: { campusId } }, { deposit: { campusId } }] });
  }
  // M2.5 批 3：org scope 过滤（同样用 OR 兜底，与 campusId 共存时合并到 AND）
  if (!orgScope.orgScopeAll) {
    const orgIds = orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"];
    ands.push({
      OR: [
        { organizationId: { in: orgIds } },
        { order: { organizationId: { in: orgIds } } },
        { deposit: { campus: { organizationId: { in: orgIds } } } },
      ],
    });
  }
  if (ands.length > 0) where.AND = ands;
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

/** 提交线下支付凭证（Order.status 0→5，Payment.status 直接 5：已支付待对账） */
export async function createOfflinePayment(input: OfflinePaymentInput, orgScope: OrgScopeInput) {
  const result = await runScopedTx(async (tx) => {
    const order = await tx.order.findFirst({
      where: withOrgScope({ id: input.orderId }, orgScope),
    });
    if (!order) throw new Error("订单不存在");
    // 仅"待支付"或"凭证被拒后回到 0"的订单允许重新提交凭证；审批已拒绝的订单不许付款
    assertOrderPayable(order);

    // 已有 Payment 处理：
    //   - status=10：已支付 → 拒绝
    //   - reviewStatus=1：待审核中 → 拒绝
    //   - 其他（status=30 已被拒 / status=0 历史遗留无凭证 / status=5 不可能到这里）→ 解绑 orderId 保留作审计孤儿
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
        // 第三方凭证提交后即视为"已支付待对账"（客户已转账，待财务核对凭证）
        // 与 Order.status=5 语义对齐；财务对账通过后 Payment.status 5→10
        status: 5,
        payMethod: "offline",
        subChannel: input.subChannel,
        proofImages: input.proofImages,
        proofRemark: input.proofRemark,
        channelOrderNo: input.channelOrderNo,
        reviewStatus: 1, // 待审核
        // M2.5 批 3 v2：事务内 Extension 不生效，显式补 organizationId（从 order 派生）
        organizationId: order.organizationId,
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

    // 课时入账（lessons #135）：钱已到客户口袋（凭证已提交）→ 生成 ClassHour
    await generateClassHoursForOrder(tx, input.orderId, "payment", payment.id);

    // 转期补差订单：支付即激活转期（v3.7.1 lessons #159 一致性修复）
    //   不等 T+1 财务对账，与 ClassHour 入账时机一致
    const r = await tryActivateTransfersForOrder(tx, input.orderId);
    return { payment, pdfIds: r.newAgreementIds };
  });

  if (result.pdfIds.length > 0) {
    triggerAgreementPdfGenerationAsync(result.pdfIds);
  }
  fireReconciliation("create-offline", result.payment.id);
  return result.payment;
}

/** 提交定金线下支付凭证（入口加 deposit.campus.organizationId 守卫） */
export async function createOfflineDepositPayment(
  input: OfflineDepositPaymentInput,
  orgScope: OrgScopeInput,
) {
  return runScopedTx(async (tx) => {
    const depositOrgWhere = orgScope.orgScopeAll
      ? {}
      : {
          campus: {
            organizationId: {
              in: orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"],
            },
          },
        };
    const deposit = await tx.deposit.findFirst({
      where: { id: input.depositId, ...depositOrgWhere },
      include: { campus: { select: { organizationId: true } } },
    });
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
        // 第三方定金凭证语义与订单一致：5（已支付待对账），财务审核通过后推到 10
        status: 5,
        payMethod: "offline",
        subChannel: input.subChannel,
        proofImages: input.proofImages,
        proofRemark: input.proofRemark,
        channelOrderNo: input.channelOrderNo,
        reviewStatus: 1, // 待审核
        // M2.5 批 3 v2：事务内 Extension 不生效，显式补 organizationId（从 deposit.campus 派生）
        organizationId: deposit.campus?.organizationId ?? null,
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
  reviewerUserId: string,
  orgScope: OrgScopeInput,
) {
  const transferActivationPdfIds: string[] = [];
  const result = await runScopedTx(async (tx) => {
    const payment = await tx.payment.findFirst({
      where: { id: paymentId, ...paymentScopeWhere(orgScope) },
    });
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
      // 注：offline 不纳入 P2-B 跨实体清分。线下转账无 payee 账户模型（系统无从得知钱实际进了
      // 哪个法人的账户），强行轮换选个微信商户当 payee 会造假账。offline 一律按本校自收，
      // P2-C 双口径视图已用 `payeeCampusId ?? bookingCampus` 兜底归本校。online 代收见微信/支付宝回调。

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

          await recycleUnconsumedClassHours(tx, payment.orderId, "作废凭证；请走退款流程");
        }
      }
    }

    return { success: true };
  });

  // 事务外：fire-and-forget 触发新合同 PDF 生成（lessons #105：串行 + 1.5s 延迟）
  if (transferActivationPdfIds.length > 0) {
    triggerAgreementPdfGenerationAsync(transferActivationPdfIds);
  }
  fireReconciliation("review", paymentId);
  return result;
}

/**
 * 标记对账异常（三种支付方式通用）
 *
 * 场景：
 *   - wechat/alipay：渠道方说"收款成功"，但财务对账时发现公司银行账户没收到（极罕见）
 *   - offline：财务怀疑凭证对应的钱可能没到/金额不符，需要进工单处理（≠ 凭证看一眼是错的，那种走「拒绝」快捷路径）
 * 行为：
 *   - Payment.reviewStatus: 1→3（对账异常）；status 维持原值（offline=5，wechat/alipay=10）
 *   - Order.status: 维持 5（不回退；钱可能在渠道方/客户手里，需人工核实后走三出口）
 *   - 写 OrderStatusLog reasonCode="reconcile_anomaly"
 *   - 写 Outbox payment.reconcile_anomaly（财务工单 + 通知运营介入）
 */
export async function markReconcileAnomaly(
  paymentId: string,
  reviewerUserId: string,
  reviewComment: string,
  orgScope: OrgScopeInput,
) {
  const result = await runScopedTx(async (tx) => {
    const payment = await tx.payment.findFirst({
      where: { id: paymentId, ...paymentScopeWhere(orgScope) },
    });
    if (!payment) throw new Error("支付单不存在");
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
  fireReconciliation("mark-anomaly", paymentId);
  return result;
}

// ========== 对账异常出口（reviewStatus=3 后的三种处理路径） ==========
//
// 当财务点「标记对账异常」后，Payment.reviewStatus=3 + Order 维持 5。
// 此时订单卡死：取消订单守卫挡（status=5 wechat/alipay），整单退费入口收紧到 status=10。
// 必须提供三条可操作出口（lessons #127：reviewStatus=3 + outbox 告警不是闭环）：
//   A. reapproveReconcileAnomaly      — 误判路径：reviewStatus 3→2 + Order 5→10
//   B. createReconcileMismatchRefund  — 金额不符：建 Refund(refundType=6) 进财务退款审批
//   C. closeReconcileLost             — 确认丢账：公司没收到钱，Order 5→30 + 副作用回滚
//
// A 路径会复用 reviewOfflinePayment approve 分支的"对账通过推 5→10"语义（含课时生成幂等
// + 转期 settle 激活）；B 路径仅创建工单，真正的退款 + Order 5→30 由
// approveReconcileMismatchRefund（finance-refund.service.ts）执行；C 路径独立内联实现。

/**
 * A. 重新对账通过（reviewStatus=3 → 2）
 *
 * 场景：财务先前误判（流水号看错、T+1 还没到、offline 凭证其实没问题等），其实钱已到公司账户。
 * 行为：
 *   - Payment.reviewStatus: 3→2（reviewComment 追写"重新对账通过：xxx"）
 *   - Payment.status:
 *     - wechat/alipay：维持 10（已收款）
 *     - offline：5→10 + 补 successTime/channelCode（复用 reviewOfflinePayment approve 语义）
 *   - Order.status: 5→10（双通过检查 + 课时生成幂等 + 转期补差激活）
 *   - 写 OrderStatusLog reasonCode="reconcile_reapprove"
 */
export async function reapproveReconcileAnomaly(
  paymentId: string,
  reviewerUserId: string,
  reviewComment: string,
  orgScope: OrgScopeInput,
) {
  const transferActivationPdfIds: string[] = [];
  const result = await runScopedTx(async (tx) => {
    const payment = await tx.payment.findFirst({
      where: { id: paymentId, ...paymentScopeWhere(orgScope) },
    });
    if (!payment) throw new Error("支付单不存在");
    const { isOffline } = assertReconcileAnomalyState(payment, "重新对账通过");

    const now = new Date();
    await tx.payment.update({
      where: { id: paymentId },
      data: {
        reviewStatus: 2,
        reviewerId: reviewerUserId,
        reviewComment: `重新对账通过：${reviewComment}`,
        reviewTime: now,
        ...(isOffline && {
          status: 10,
          successTime: now,
          channelCode: `offline_${payment.subChannel}`,
        }),
      },
    });
    // offline 不纳入 P2-B 清分（无 payee 账户模型，见 reviewOfflinePayment 同款注释）；
    // wechat/alipay 重新对账时 payment 早在回调阶段已登记代收（按 paymentId 幂等），此处无需重记。

    if (payment.orderId) {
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
            reasonCode: "reconcile_reapprove",
            reason: `重新对账通过（${payment.payMethod ?? "unknown"}）：${reviewComment}`,
            operatorId: reviewerUserId,
            metadata: {
              paymentId,
              payMethod: payment.payMethod,
              channelOrderNo: payment.channelOrderNo,
              reviewComment,
            },
          },
        });
        // 课时生成幂等（已存在则跳过）
        await generateClassHoursForOrder(tx, payment.orderId, "payment", paymentId);
        // 转期补差订单：激活关联 PeriodTransfer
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

    return { success: true };
  });

  if (transferActivationPdfIds.length > 0) {
    triggerAgreementPdfGenerationAsync(transferActivationPdfIds);
  }
  fireReconciliation("reapprove", paymentId);
  return result;
}

/**
 * B. 金额不符 → 创建退款工单（refundType=6）
 *
 * 场景：钱到了但和订单价对不上（少收或多收），公司决定退回客户、不在系统里"修补"。
 *   - wechat/alipay：渠道方说收到 N，公司账户实到 M（N≠M）
 *   - offline：凭证显示 N，财务核实实到 M（如 POS 扣多/少、转账写错金额）
 * 行为：
 *   - 校验 reviewStatus=3 + Order.status=5 + ClassHour 未消耗
 *   - Payment.reviewStatus: 3→2（异常已处理 = 认定实到 actualAmount）
 *   - Payment.status: 维持原值（offline=5，wechat/alipay=10；等退款审批通过才推进到 20）
 *   - Order.status: 维持 5（等退款审批通过才 5→30）
 *   - 建一条 Refund(refundType=6, refundPrice=actualAmount, approvalStatus=0)
 *   - 写 OrderStatusLog reasonCode="reconcile_mismatch_refund_pending"
 *
 * 真正的退款（钱原路退 + Order 5→30 + 副作用回滚）由
 * approveReconcileMismatchRefund（finance-refund.service.ts）执行。
 */
export async function createReconcileMismatchRefund(
  paymentId: string,
  reviewerUserId: string,
  actualAmount: number,
  reviewComment: string,
  orgScope: OrgScopeInput,
) {
  const result = await runScopedTx(async (tx) => {
    const payment = await tx.payment.findFirst({
      where: { id: paymentId, ...paymentScopeWhere(orgScope) },
    });
    if (!payment) throw new Error("支付单不存在");
    assertReconcileAnomalyState(payment, "金额不符退款");
    if (!payment.orderId) throw new Error("该支付单未关联订单");
    if (actualAmount <= 0) throw new Error("实际到账金额必须大于 0");
    if (actualAmount === payment.price) {
      throw new Error("实际到账金额等于订单金额，请走「重新对账通过」");
    }

    const order = await tx.order.findUnique({
      where: { id: payment.orderId },
      select: { id: true, no: true, status: true, studentId: true, campusId: true, items: { select: { courseId: true }, take: 1 } },
    });
    if (!order) throw new Error("订单不存在");
    if (order.status !== 5) {
      throw new Error(`订单状态不是「已支付待对账」(当前 ${order.status})，不允许走金额不符退款`);
    }

    // 课时未消耗守卫（5 状态下理论上未消耗，但防御性检查；本步骤不实际回收，等审批通过才回）
    const classHours = await tx.classHour.findMany({
      where: { orderId: order.id },
      select: { period: true, periodRemains: true },
    });
    const consumed = classHours.filter((ch) => ch.periodRemains < ch.period);
    if (consumed.length > 0) {
      throw new Error(`订单已开始上课（${consumed.length} 笔课时已消耗），无法直接走金额不符退款`);
    }

    // 幂等：同一 paymentId 已有 refundType=6 pending 工单则不重复建
    const existing = await tx.refund.findFirst({
      where: { paymentId: payment.id, refundType: 6, approvalStatus: { in: [0, 1] } },
      select: { id: true, no: true, approvalStatus: true },
    });
    if (existing) {
      throw new Error(
        `该支付单已存在金额不符退款工单（${existing.no}，状态 ${existing.approvalStatus === 0 ? "待审批" : "已审批"}），请等待财务处理`,
      );
    }

    // 1) Payment.reviewStatus 3→2（异常已处理）
    await tx.payment.update({
      where: { id: paymentId },
      data: {
        reviewStatus: 2,
        reviewerId: reviewerUserId,
        reviewComment: `金额不符（实到 ${actualAmount} 分 / 应付 ${payment.price} 分）：${reviewComment}`,
        reviewTime: new Date(),
      },
    });

    // 2) 创建 Refund(refundType=6) 工单
    const refundOrgId = await resolveRefundOrgIdInTx(tx, {
      campusId: order.campusId,
      paymentId: payment.id,
      orderId: order.id,
    });
    const refund = await tx.refund.create({
      data: {
        no: generateRefundNo(),
        refundType: 6,
        paymentId: payment.id,
        studentId: order.studentId,
        courseId: order.items[0]?.courseId ?? null,
        campusId: order.campusId,
        organizationId: refundOrgId,
        refundPrice: actualAmount, // 退给客户的金额 = 实到金额（全额原路退）
        reason: `对账金额不符：实到 ${actualAmount} / 应付 ${payment.price}（${reviewComment}）`,
        approvalStatus: 0,
        operatorId: reviewerUserId,
        status: 0,
        plan: {
          mode: "reconcile_mismatch",
          orderId: order.id,
          orderNo: order.no,
          paymentId: payment.id,
          payMethod: payment.payMethod ?? "unknown",
          channelOrderNo: payment.channelOrderNo,
          orderPrice: payment.price,
          actualAmount,
          delta: payment.price - actualAmount, // >0 少收，<0 多收
          reviewComment,
        } as Prisma.InputJsonValue,
      },
    });

    // 3) 审计日志
    await tx.orderStatusLog.create({
      data: {
        orderId: order.id,
        fromStatus: 5,
        toStatus: 5, // 订单状态不变，仅记账
        reasonCode: "reconcile_mismatch_refund_pending",
        reason: `对账金额不符，已建退款工单 ${refund.no}（实到 ${actualAmount} / 应付 ${payment.price}）`,
        operatorId: reviewerUserId,
        metadata: {
          paymentId,
          refundId: refund.id,
          payMethod: payment.payMethod,
          orderPrice: payment.price,
          actualAmount,
          delta: payment.price - actualAmount,
          reviewComment,
        },
      },
    });

    // 4) Outbox 通知（财务退款审批列表）
    await tx.outboxEvent.create({
      data: {
        topic: "payment.reconcile_mismatch_refund_created",
        payload: {
          orderId: order.id,
          orderNo: order.no,
          paymentId: payment.id,
          refundId: refund.id,
          payMethod: payment.payMethod,
          orderPrice: payment.price,
          actualAmount,
          delta: payment.price - actualAmount,
          reviewerUserId,
          reviewComment,
          occurredAt: new Date().toISOString(),
        },
      },
    });

    return {
      refundId: refund.id,
      refundNo: refund.no,
      actualAmount,
      delta: payment.price - actualAmount,
    };
  });
  fireReconciliation("mismatch-refund-create", paymentId);
  fireRefund("reconcile-mismatch-create", result.refundId);
  return result;
}

/**
 * C. 确认丢账 → 关闭订单（refundType=N/A，不退款）
 *
 * 场景：财务到渠道方商户后台确认渠道方退回 / 没结算到公司账户，公司根本没收到钱。
 *   - wechat/alipay：渠道方说已收但实际未结算
 *   - offline：财务核实凭证对应的钱根本没到（如转账失败、凭证伪造）
 * 行为：
 *   - 校验 reviewStatus=3 + Order.status=5 + ClassHour 未消耗
 *   - Payment.status: → 30（已关闭；offline 从 5、wechat/alipay 从 10；reviewStatus=3 保持）
 *   - Order.status: 5→30 + cancelReasonCode="reconcile_lost"
 *   - 释放副作用：课时回收 + 优惠券/线索码/定金硬释放
 *   - 写 OrderStatusLog + Outbox payment.reconcile_lost
 *
 * 与 closeOrder 退款流程不同：这里**不建 Refund 工单**，因为公司没收到钱无款可退。
 * 如果"丢账"判断错误（其实收到了），后续无法回滚；财务审慎操作。
 */
export async function closeReconcileLost(
  paymentId: string,
  reviewerUserId: string,
  reviewComment: string,
  orgScope: OrgScopeInput,
) {
  const result = await runScopedTx(async (tx) => {
    const payment = await tx.payment.findFirst({
      where: { id: paymentId, ...paymentScopeWhere(orgScope) },
    });
    if (!payment) throw new Error("支付单不存在");
    assertReconcileAnomalyState(payment, "确认丢账并关闭");
    if (!payment.orderId) throw new Error("该支付单未关联订单");

    const order = await tx.order.findUnique({
      where: { id: payment.orderId },
      include: {
        student: { select: { name: true } },
        items: { select: { courseName: true }, take: 1 },
      },
    });
    if (!order) throw new Error("订单不存在");
    if (order.status !== 5) {
      throw new Error(`订单状态不是「已支付待对账」(当前 ${order.status})，不允许走确认丢账`);
    }

    const now = new Date();

    // 副作用快照
    const couponsToRelease = await tx.coupon.findMany({
      where: { orderId: order.id }, select: { id: true, discountPrice: true },
    });
    const promotionCodesToRelease = await tx.promotionCode.findMany({
      where: { orderId: order.id }, select: { id: true, discountPrice: true },
    });
    const depositsToRelease = await tx.deposit.findMany({
      where: { appliedOrderId: order.id, status: 2 }, select: { id: true, amount: true },
    });

    // 硬释放副作用
    await tx.coupon.updateMany({
      where: { orderId: order.id },
      data: { status: 1, orderId: null, dealTime: null },
    });
    await tx.promotionCode.updateMany({
      where: { orderId: order.id },
      data: { status: 1, orderId: null, studentId: null, dealTime: null },
    });
    await tx.deposit.updateMany({
      where: { appliedOrderId: order.id, status: 2 },
      data: { status: 1, appliedOrderId: null, appliedAt: null },
    });

    // 课时回收
    const { recycled: recycledCount, ids: recyclableClassHourIds } =
      await recycleUnconsumedClassHours(tx, order.id, "确认丢账");

    // Payment 10→30（关闭，reviewStatus 维持 3 作为审计标记）
    await tx.payment.update({
      where: { id: paymentId },
      data: { status: 30 },
    });

    // Order 5→30
    await tx.order.update({
      where: { id: order.id },
      data: {
        status: 30,
        cancelledAt: now,
        cancelReasonCode: "reconcile_lost",
        cancelReason: `确认丢账关闭（${payment.payMethod ?? "unknown"}）：${reviewComment}`,
        cancelledById: reviewerUserId,
      },
    });

    const releasedCouponAmount = couponsToRelease.reduce((s, c) => s + (c.discountPrice ?? 0), 0);
    const releasedPromotionCodeAmount = promotionCodesToRelease.reduce((s, p) => s + (p.discountPrice ?? 0), 0);
    const releasedDepositAmount = depositsToRelease.reduce((s, d) => s + d.amount, 0);

    await tx.orderStatusLog.create({
      data: {
        orderId: order.id,
        fromStatus: 5,
        toStatus: 30,
        reasonCode: "reconcile_lost",
        reason: `确认丢账关闭（${payment.payMethod ?? "unknown"}）：${reviewComment}`,
        operatorId: reviewerUserId,
        metadata: {
          paymentId,
          payMethod: payment.payMethod,
          channelOrderNo: payment.channelOrderNo,
          paymentAmount: payment.price,
          releasedCouponIds: couponsToRelease.map((c) => c.id),
          releasedPromotionCodeIds: promotionCodesToRelease.map((p) => p.id),
          releasedDepositIds: depositsToRelease.map((d) => d.id),
          releasedCouponAmount,
          releasedPromotionCodeAmount,
          releasedDepositAmount,
          recycledClassHourIds: recyclableClassHourIds,
          recycledClassHourCount: recycledCount,
          reviewComment,
        },
      },
    });

    await tx.outboxEvent.create({
      data: {
        topic: "payment.reconcile_lost",
        payload: {
          orderId: order.id,
          orderNo: order.no,
          studentId: order.studentId,
          studentName: order.student.name,
          firstCourseName: order.items[0]?.courseName ?? "课程",
          paymentId,
          payMethod: payment.payMethod,
          channelOrderNo: payment.channelOrderNo,
          paymentAmount: payment.price,
          campusId: order.campusId,
          reviewerUserId,
          reviewComment,
          occurredAt: now.toISOString(),
        },
      },
    });

    return {
      orderId: order.id,
      paymentId,
      recycledClassHourCount: recycledCount,
      releasedAmounts: {
        coupon: releasedCouponAmount,
        promotionCode: releasedPromotionCodeAmount,
        deposit: releasedDepositAmount,
      },
    };
  });
  fireReconciliation("close-lost", paymentId);
  return result;
}

// ========== 微信支付（Native 扫码） ==========

/** 创建微信支付单，返回 code_url 供前端生成二维码（入口加 order org 守卫） */
export async function createWechatPayment(orderId: string, orgScope: OrgScopeInput, opts?: ResolvePayeeOpts) {
  return runScopedTx(async (tx) => {
    const order = await tx.order.findFirst({
      where: withOrgScope({ id: orderId }, orgScope),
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
        const exRef = await getPayeeCredentialRef(tx, existing.payeeAccountId);
        try { await closeWechatOrder(existing.no, exRef); } catch (e) {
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

    // P1 多商户：选本校微信收款账户 → 用其凭证下单 + 专属回调地址（带 accountId）
    // P2-A：opts.payeeAccountId 人工指定覆盖（跨 org 红线由 resolvePayeeAccount 守卫）；金额纳入限额判断
    const payee = await resolvePayeeAccount(tx, order.campusId, "wechat", totalFen, opts);

    // 调用微信支付 Native 下单接口
    const codeUrl = await createNativeOrder({
      outTradeNo: paymentNo,
      description: `本乐戏剧-${order.student.name}课程费`,
      totalAmount: totalFen,
      attach: orderId,
    }, { credentialRef: payee.credentialRef, notifyUrl: buildPaymentNotifyUrl("wechat", payee.id) });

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
        // M2.5 批 3 v2：事务内 Extension 不生效，显式补 organizationId
        organizationId: order.organizationId,
        // P1 收款主体（与记账归属 organizationId 分离）
        payeeAccountId: payee.id,
        payeeCampusId: payee.campusId,
        payeeOrgId: payee.organizationId,
      },
    });

    return { paymentId: payment.id, codeUrl };
  });
}

/** 定金微信支付 — 创建微信支付单（入口加 deposit.campus.organizationId 守卫） */
export async function createWechatDepositPayment(depositId: string, orgScope: OrgScopeInput, opts?: ResolvePayeeOpts) {
  return runScopedTx(async (tx) => {
    const depositOrgWhere = orgScope.orgScopeAll
      ? {}
      : {
          campus: {
            organizationId: {
              in: orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"],
            },
          },
        };
    const deposit = await tx.deposit.findFirst({
      where: { id: depositId, ...depositOrgWhere },
      include: {
        student: { select: { name: true } },
        campus: { select: { organizationId: true } },
      },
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
        const exRef = await getPayeeCredentialRef(tx, existing.payeeAccountId);
        try { await closeWechatOrder(existing.no, exRef); } catch (e) {
          console.warn("[wechat] 关闭旧订单失败（已忽略）:", e);
        }
      }
      // 旧 Payment 改 status=30 + depositId=null（保留审计；清 unique 字段避免冲突）
      await tx.payment.update({
        where: { id: existing.id },
        data: { status: 30, depositId: null },
      });
    }

    if (!deposit.campusId) throw new Error("定金记录缺少校区，无法选择收款账户");
    const paymentNo = generatePaymentNo("D");
    // deposit.amount 在 DB 即"分"，微信支付 v3 期望"分"，直接传
    const totalFen = deposit.amount;

    // P1 多商户：选本校微信收款账户（P2-A：opts 人工指定覆盖）；金额纳入限额判断
    const payee = await resolvePayeeAccount(tx, deposit.campusId, "wechat", totalFen, opts);

    const codeUrl = await createNativeOrder({
      outTradeNo: paymentNo,
      description: `本乐戏剧-${deposit.student.name}定金`,
      totalAmount: totalFen,
      attach: depositId,
    }, { credentialRef: payee.credentialRef, notifyUrl: buildPaymentNotifyUrl("wechat", payee.id) });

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
        // M2.5 批 3 v2：事务内 Extension 不生效，显式补 organizationId（从 deposit.campus 派生）
        organizationId: deposit.campus?.organizationId ?? null,
        payeeAccountId: payee.id,
        payeeCampusId: payee.campusId,
        payeeOrgId: payee.organizationId,
      },
    });

    return { paymentId: payment.id, codeUrl };
  });
}

// ========== 支付宝当面付 ==========

/** 订单支付宝支付 — 创建当面付预下单，返回二维码（入口加 order org 守卫） */
export async function createAlipayPayment(orderId: string, orgScope: OrgScopeInput, opts?: ResolvePayeeOpts) {
  return runScopedTx(async (tx) => {
    const order = await tx.order.findFirst({
      where: withOrgScope({ id: orderId }, orgScope),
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

    // P1 多商户：选本校支付宝收款账户 → 用其凭证下单 + 专属回调地址（带 accountId）
    // P2-A：opts.payeeAccountId 人工指定覆盖（跨 org 红线由 resolvePayeeAccount 守卫）；金额纳入限额判断
    const payee = await resolvePayeeAccount(tx, order.campusId, "alipay", order.payPrice, opts);

    // 调用支付宝当面付预创建
    const qrCode = await createPrecreateOrder({
      outTradeNo: paymentNo,
      subject: `本乐戏剧-${order.student.name}课程费`,
      totalAmount: amountYuan,
    }, { credentialRef: payee.credentialRef, notifyUrl: buildPaymentNotifyUrl("alipay", payee.id) });

    const payment = await tx.payment.create({
      data: {
        no: paymentNo,
        orderId,
        price: order.payPrice,
        status: 0,
        payMethod: "alipay",
        channelOrderNo: qrCode, // 暂存二维码内容，回调时更新为支付宝交易号
        expireTime: new Date(Date.now() + 30 * 60 * 1000),
        // M2.5 批 3 v2：事务内 Extension 不生效，显式补 organizationId
        organizationId: order.organizationId,
        // P1 收款主体（与记账归属 organizationId 分离）
        payeeAccountId: payee.id,
        payeeCampusId: payee.campusId,
        payeeOrgId: payee.organizationId,
      },
    });

    return { paymentId: payment.id, codeUrl: qrCode };
  });
}

/** 定金支付宝支付 — 创建当面付预下单（入口加 deposit.campus.organizationId 守卫） */
export async function createAlipayDepositPayment(depositId: string, orgScope: OrgScopeInput, opts?: ResolvePayeeOpts) {
  return runScopedTx(async (tx) => {
    const depositOrgWhere = orgScope.orgScopeAll
      ? {}
      : {
          campus: {
            organizationId: {
              in: orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"],
            },
          },
        };
    const deposit = await tx.deposit.findFirst({
      where: { id: depositId, ...depositOrgWhere },
      include: {
        student: { select: { name: true } },
        campus: { select: { organizationId: true } },
      },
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

    if (!deposit.campusId) throw new Error("定金记录缺少校区，无法选择收款账户");
    const paymentNo = generatePaymentNo("D");
    const amountYuan = fenToYuan(deposit.amount);

    // P1 多商户：选本校支付宝收款账户（P2-A：opts 人工指定覆盖）；金额纳入限额判断
    const payee = await resolvePayeeAccount(tx, deposit.campusId, "alipay", deposit.amount, opts);

    const qrCode = await createPrecreateOrder({
      outTradeNo: paymentNo,
      subject: `本乐戏剧-${deposit.student.name}定金`,
      totalAmount: amountYuan,
    }, { credentialRef: payee.credentialRef, notifyUrl: buildPaymentNotifyUrl("alipay", payee.id) });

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
        // M2.5 批 3 v2：事务内 Extension 不生效，显式补 organizationId（从 deposit.campus 派生）
        organizationId: deposit.campus?.organizationId ?? null,
        payeeAccountId: payee.id,
        payeeCampusId: payee.campusId,
        payeeOrgId: payee.organizationId,
      },
    });

    return { paymentId: payment.id, codeUrl: qrCode };
  });
}

/** 处理支付宝异步通知回调（幂等 + 已取消订单防复活） */
export async function handleAlipayNotify(notifyData: AlipayNotifyData, expectedAccountId?: string) {
  const { out_trade_no, trade_no, trade_status, gmt_payment } = notifyData;

  if (trade_status !== "TRADE_SUCCESS" && trade_status !== "TRADE_FINISHED") {
    console.log(`[支付宝回调] 非成功状态: ${trade_status} (${out_trade_no})`);
    return;
  }

  const result = await runScopedTx(async (tx) => {
    let pdfIds: string[] = [];
    const payment = await tx.payment.findFirst({ where: { no: out_trade_no } });
    if (!payment) {
      console.error(`[支付宝回调] 找不到支付单: ${out_trade_no}`);
      throw new Error("支付单不存在");
    }

    // 多商户回调安全校验（P1）：URL 的 accountId 必须 == 支付单收款账户，防止拿 A 商户回调地址推进 B 的支付。
    // 旧无参路由不传 expectedAccountId → 跳过（灰度兼容全局商户旧单）。
    if (expectedAccountId && payment.payeeAccountId !== expectedAccountId) {
      console.error(`[支付宝回调] accountId 与支付单收款账户不符: url=${expectedAccountId} payment=${payment.payeeAccountId} (${out_trade_no})`);
      throw new Error("回调收款账户不匹配");
    }

    // 幂等：已支付则跳过
    if (payment.status === 10) {
      console.log(`[支付宝回调] 支付单已处理，跳过: ${out_trade_no}`);
      return;
    }

    // 金额一致性校验（P3-1）：回调金额 ≠ 下单金额 → 不推进状态/不生成课时，记异常通知财务。
    // 支付宝 total_amount 为「元」字符串，换算成整数分与 payment.price 比对。
    const alipayCents = Math.round(parseFloat(notifyData.total_amount) * 100);
    if (Number.isFinite(alipayCents) && alipayCents !== payment.price) {
      await tx.outboxEvent.create({
        data: {
          topic: "payment.amount_mismatch",
          payload: {
            paymentId: payment.id,
            orderId: payment.orderId,
            payMethod: "alipay",
            channelOrderNo: trade_no,
            expectedCents: payment.price,
            notifyCents: alipayCents,
            occurredAt: new Date().toISOString(),
          },
        },
      });
      console.error(
        `[支付宝回调] 金额不符，拒绝推进: ${out_trade_no} 期望¥${(payment.price / 100).toFixed(2)} 实收¥${notifyData.total_amount}`,
      );
      return;
    }
    if (!Number.isFinite(alipayCents)) {
      // 金额字段缺失/非法：保留原幂等推进（不误拒正常支付），但记监控避免静默 fail-open（Codex P2）。
      console.warn(`[支付宝回调] total_amount 不可解析，跳过金额校验: ${out_trade_no} raw=${notifyData.total_amount}`);
    }

    // 防御：取消后晚到的回调（订单已 status=30），不复活订单
    if (payment.orderId) {
      const order = await tx.order.findUnique({ where: { id: payment.orderId } });
      if (order?.status === 30) {
        // 乐观并发守卫（Codex P1）：取消分支也用 updateMany 带条件，count=0 说明另一并发回调
        // 已把 payment 推到 10/20 → 跳过，避免重复写 OrderStatusLog/Outbox 通知财务两次。
        const cancelUpd = await tx.payment.updateMany({
          where: { id: payment.id, status: { notIn: [10, 20] } },
          data: {
            status: 20, // 已退款（待财务介入）
            channelCode: "alipay_precreate",
            channelOrderNo: trade_no,
            successTime: gmt_payment ? new Date(gmt_payment) : new Date(),
          },
        });
        if (cancelUpd.count === 0) {
          console.log(`[支付宝回调] 取消分支并发已处理，跳过: ${out_trade_no}`);
          return;
        }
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
    // 乐观并发守卫（P3-2）：updateMany 带 status!=10 条件；count=0 说明另一并发回调已处理 → 跳过，
    // 关掉「两个回调都通过上面幂等读、都推进+重复生成课时」的并发窗口（默认 ReadCommitted 下存在）。
    const upd = await tx.payment.updateMany({
      where: { id: payment.id, status: { not: 10 } },
      data: {
        status: 10,
        reviewStatus: 1, // 已收款，财务对账中（T+1 结算到银行）
        channelCode: "alipay_precreate",
        channelOrderNo: trade_no,
        successTime: gmt_payment ? new Date(gmt_payment) : new Date(),
      },
    });
    if (upd.count === 0) {
      console.log(`[支付宝回调] 并发已被其它回调处理，跳过: ${out_trade_no}`);
      return;
    }
    await recordInterEntitySettlement(tx, payment.id); // P2-B 代收登记（支付宝回调 →10）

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
        // 转期补差订单：支付即激活（v3.7.1 一致性修复）
        const r = await tryActivateTransfersForOrder(tx, payment.orderId);
        pdfIds = r.newAgreementIds;
      }
    }

    console.log(`[支付宝回调] 处理成功: ${out_trade_no} → ${trade_no}`);
    return { pdfIds };
  });

  if (result?.pdfIds.length) triggerAgreementPdfGenerationAsync(result.pdfIds);
}

/** 处理微信支付回调（幂等 + 已取消订单防复活） */
export async function handleWechatNotify(notifyData: DecryptedPaymentNotify, expectedAccountId?: string) {
  const { out_trade_no, transaction_id, trade_state, success_time } = notifyData;

  if (trade_state !== "SUCCESS") {
    console.log(`[微信支付回调] 非成功状态: ${trade_state} (${out_trade_no})`);
    return;
  }

  const result = await runScopedTx(async (tx) => {
    let pdfIds: string[] = [];
    // 根据商户订单号查找支付单
    const payment = await tx.payment.findFirst({
      where: { no: out_trade_no },
    });

    if (!payment) {
      console.error(`[微信支付回调] 找不到支付单: ${out_trade_no}`);
      throw new Error("支付单不存在");
    }

    // 多商户回调安全校验（P1）：URL 的 accountId 必须 == 支付单收款账户，防止拿 A 商户回调地址推进 B 的支付。
    // 旧无参路由不传 expectedAccountId → 跳过（灰度兼容全局商户旧单）。
    if (expectedAccountId && payment.payeeAccountId !== expectedAccountId) {
      console.error(`[微信支付回调] accountId 与支付单收款账户不符: url=${expectedAccountId} payment=${payment.payeeAccountId} (${out_trade_no})`);
      throw new Error("回调收款账户不匹配");
    }

    // 幂等：已支付则跳过
    if (payment.status === 10) {
      console.log(`[微信支付回调] 支付单已处理，跳过: ${out_trade_no}`);
      return;
    }

    // 金额一致性校验（P3-1）：回调金额 ≠ 下单金额 → 不推进状态/不生成课时，记异常通知财务。
    // 微信 amount.total 已是整数分，直接与 payment.price 比对。
    const wechatCents = notifyData.amount?.total;
    if (typeof wechatCents === "number" && wechatCents !== payment.price) {
      await tx.outboxEvent.create({
        data: {
          topic: "payment.amount_mismatch",
          payload: {
            paymentId: payment.id,
            orderId: payment.orderId,
            payMethod: "wechat",
            channelOrderNo: transaction_id,
            expectedCents: payment.price,
            notifyCents: wechatCents,
            occurredAt: new Date().toISOString(),
          },
        },
      });
      console.error(
        `[微信支付回调] 金额不符，拒绝推进: ${out_trade_no} 期望¥${(payment.price / 100).toFixed(2)} 实收¥${(wechatCents / 100).toFixed(2)}`,
      );
      return;
    }
    if (typeof wechatCents !== "number") {
      // 金额字段缺失：保留原幂等推进（不误拒正常支付），但记监控避免静默 fail-open（Codex P2）。
      console.warn(`[微信支付回调] amount.total 缺失，跳过金额校验: ${out_trade_no}`);
    }

    // 防御：取消后晚到的回调（订单已 status=30），不复活订单
    if (payment.orderId) {
      const order = await tx.order.findUnique({ where: { id: payment.orderId } });
      if (order?.status === 30) {
        // 乐观并发守卫（Codex P1）：取消分支也用 updateMany 带条件，count=0 说明另一并发回调
        // 已把 payment 推到 10/20 → 跳过，避免重复写 OrderStatusLog/Outbox 通知财务两次。
        const cancelUpd = await tx.payment.updateMany({
          where: { id: payment.id, status: { notIn: [10, 20] } },
          data: {
            status: 20, // 已退款（待财务介入）
            channelCode: "wechat_native",
            channelOrderNo: transaction_id,
            successTime: success_time ? new Date(success_time) : new Date(),
          },
        });
        if (cancelUpd.count === 0) {
          console.log(`[微信支付回调] 取消分支并发已处理，跳过: ${out_trade_no}`);
          return;
        }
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
    // 乐观并发守卫（P3-2）：updateMany 带 status!=10 条件；count=0 说明另一并发回调已处理 → 跳过。
    const upd = await tx.payment.updateMany({
      where: { id: payment.id, status: { not: 10 } },
      data: {
        status: 10,
        reviewStatus: 1, // 已收款，财务对账中（T+1 结算到银行）
        channelCode: "wechat_native",
        channelOrderNo: transaction_id,
        successTime: success_time ? new Date(success_time) : new Date(),
      },
    });
    if (upd.count === 0) {
      console.log(`[微信支付回调] 并发已被其它回调处理，跳过: ${out_trade_no}`);
      return;
    }
    await recordInterEntitySettlement(tx, payment.id); // P2-B 代收登记（微信回调 →10）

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
        // 转期补差订单：支付即激活（v3.7.1 一致性修复）
        const r = await tryActivateTransfersForOrder(tx, payment.orderId);
        pdfIds = r.newAgreementIds;
      }
    }

    console.log(`[微信支付回调] 处理成功: ${out_trade_no} → ${transaction_id}`);
    return { pdfIds };
  });

  if (result?.pdfIds.length) triggerAgreementPdfGenerationAsync(result.pdfIds);
}

/** 查询单个支付单状态（用于前端轮询；入口加 org 守卫） */
export async function getPaymentStatus(paymentId: string, orgScope: OrgScopeInput) {
  const payment = await prisma.payment.findFirst({
    where: { id: paymentId, ...paymentScopeWhere(orgScope) },
    select: { id: true, status: true, successTime: true },
  });
  if (!payment) throw new Error("支付单不存在");
  return payment;
}

// ========== 模拟支付 ==========

/** 模拟支付成功回调（开发用，对齐微信/支付宝路径：→ status=5；入口加 org 守卫） */
export async function simulatePaymentSuccess(paymentId: string, orgScope: OrgScopeInput) {
  const result = await runScopedTx(async (tx) => {
    const payment = await tx.payment.findFirst({
      where: { id: paymentId, ...paymentScopeWhere(orgScope) },
    });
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
        return { success: true, pdfIds: [] as string[] };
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
    await recordInterEntitySettlement(tx, paymentId); // P2-B 代收登记（mock 支付 →10）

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
        // 转期补差订单：支付即激活（v3.7.1 一致性修复）
        const r = await tryActivateTransfersForOrder(tx, payment.orderId);
        return { success: true, pdfIds: r.newAgreementIds };
      }
    }

    return { success: true, pdfIds: [] as string[] };
  });

  if (result.pdfIds.length > 0) {
    triggerAgreementPdfGenerationAsync(result.pdfIds);
  }
  return { success: result.success };
}
