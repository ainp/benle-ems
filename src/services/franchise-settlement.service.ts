import { prisma } from "@/lib/prisma";
import {
  periodMonthRange,
  type GenerateSettlementInput,
  type ListSettlementsInput,
  type MarkPaidInput,
  type MarkDisputeInput,
} from "@/schemas/franchise-settlement";
import { notifyHqFinance } from "@/lib/notifications/notify-hq-finance";
import type { Prisma } from "@prisma/client";

/**
 * FranchiseSettlement service（M3.1 加盟商月度分润）
 *
 * 营收口径（已对账口径，见 lessons #134 #136）：
 *   - grossRevenue   = Σ Payment.price WHERE status=10 AND successTime in month AND order.organizationId=orgId
 *   - tuitionRevenue = Σ OrderItemPeriod.tuition       WHERE 同上批 order
 *   - textbookRevenue = Σ OrderItemPeriod.textbookPaid WHERE 同上批 order
 *   - refundAmount   = Σ Refund.refundPrice WHERE approvalStatus=1 AND approvedAt in month AND organizationId=orgId
 *   - netRevenue     = max(0, grossRevenue - refundAmount)
 *
 *   注：tuition + textbook 不一定等于 gross（差额来自商品项/押金等），按 royaltyBase 各取所需
 *
 * 分润：
 *   - base = grossRevenue / netRevenue / tuitionRevenue（按 agreement.royaltyBase 决定）
 *   - 保底：if (grossRevenue < minMonthlyRevenue) base = minMonthlyRevenue（按保底底数算分润）
 *   - royaltyAmount = floor(base * royaltyRate)
 *   - totalPayable = royaltyAmount + monthlyManagementFee
 *
 * 状态机：1（已生成待确认）→ 2（加盟商已确认）→ 3（已付款）→ 5（已核销）；可 → 4（争议）→ 1（重发）
 */

// ====== 类型 ======

export interface FranchiseSettlementScope {
  /** HQ 视角（super_admin / hq_admin / hq_finance / hq_bd），全部可见但写动作受 isHqFinance 限制 */
  isHq: boolean;
  /** M3-A：总部财务身份（super_admin OR hq_finance）— 仅这两类可触发生成/核销/重置（写动作）
   *  hq_admin / hq_bd 仅可读 + 代签（confirm/markPaid/markDispute），不可触发财务结算动作 */
  isHqFinance: boolean;
  /** 非 HQ 时，仅这些 orgIds 内的记录可见 */
  orgIds: string[];
  /** 当前操作者 userId（审计用，预留） */
  userId: string;
}

export class FranchiseSettlementError extends Error {
  constructor(message: string, public code: string = "BUSINESS_ERROR") {
    super(message);
  }
}

type SettlementNotificationOrg = {
  code: string;
  name: string;
  shortName: string | null;
};

type PendingSettlementNotificationRow = {
  id: string;
  periodMonth: string;
  organizationId: string;
  totalPayableCents: bigint | number;
  organization: SettlementNotificationOrg;
};

const NOTIFICATION_TITLE_MAX_LENGTH = 200;

function truncateForTitle(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  if (maxLength <= 0) return "";
  if (maxLength <= 3) return text.slice(0, maxLength);
  return `${text.slice(0, maxLength - 3)}...`;
}

function settlementNotificationTitle(
  organization: SettlementNotificationOrg,
  periodMonth: string,
  suffix: string,
): string {
  const tail = ` ${periodMonth} ${suffix}`;
  const preferredName = organization.shortName?.trim() || organization.code.trim() || organization.name;
  const maxNameLength = NOTIFICATION_TITLE_MAX_LENGTH - tail.length;
  return `${truncateForTitle(preferredName, maxNameLength)}${tail}`;
}

async function sendPendingSettlementNotification(settlement: PendingSettlementNotificationRow) {
  const rels = await prisma.userOrganization.findMany({
    where: {
      organizationId: settlement.organizationId,
      scopeRole: { in: ["franchisee_owner", "franchisee_admin"] },
      user: { status: 1 },
    },
    select: { userId: true },
  });
  const userIds = Array.from(new Set(rels.map((r) => r.userId)));
  if (userIds.length === 0) return { sent: 0, skipped: "no_recipients" as const };

  const existing = await prisma.notification.findMany({
    where: {
      type: "franchise_settlement_pending",
      userId: { in: userIds },
      body: { path: ["settlementId"], equals: settlement.id },
    },
    select: { userId: true },
  });
  const existingUserIds = new Set(existing.map((n) => n.userId).filter((id): id is string => Boolean(id)));
  const missingUserIds = userIds.filter((uid) => !existingUserIds.has(uid));
  if (missingUserIds.length === 0) return { sent: 0, skipped: "exists" as const };

  const body = {
    settlementId: settlement.id,
    periodMonth: settlement.periodMonth,
    organizationName: settlement.organization.name,
    totalPayableCents: Number(settlement.totalPayableCents),
    link: `/admin/franchise/settlements?id=${settlement.id}`,
    actionHint: "请前往加盟分润页确认无误后等待付款",
  } satisfies Prisma.InputJsonObject;

  await prisma.notification.createMany({
    data: missingUserIds.map((uid) => ({
      userId: uid,
      type: "franchise_settlement_pending",
      title: settlementNotificationTitle(settlement.organization, settlement.periodMonth, "月度分润已生成，请确认"),
      body,
      relatedType: "franchise_settlement",
      relatedId: `pending:${settlement.id}`,
    })),
  });

  return { sent: missingUserIds.length, skipped: null };
}

export async function ensurePendingSettlementNotification(settlementId: string) {
  const settlement = await prisma.franchiseSettlement.findUnique({
    where: { id: settlementId },
    include: { organization: { select: { code: true, name: true, shortName: true } } },
  });
  if (!settlement) throw new FranchiseSettlementError("月结记录不存在", "NOT_FOUND");
  // Why: 仅 status=1 待确认月结允许补发 pending 通知；已确认/已付款/争议/已核销态不应再推过期"请确认"提醒
  if (settlement.status !== 1) return { sent: 0, skipped: "not_pending" as const };
  return sendPendingSettlementNotification(settlement);
}

// ====== 出口 transform：BigInt → number（金额都在 Number.MAX_SAFE_INTEGER 安全范围内）======

const BIGINT_FIELDS = [
  "grossRevenueCents", "netRevenueCents", "tuitionRevenueCents", "textbookRevenueCents",
  "royaltyAmountCents", "managementFeeCents", "totalPayableCents",
] as const;

function toPlain<T extends Record<string, unknown>>(row: T): T {
  const out: Record<string, unknown> = { ...row };
  for (const f of BIGINT_FIELDS) {
    const v = out[f];
    if (typeof v === "bigint") out[f] = Number(v);
  }
  // agreement.royaltyRate / monthlyManagementFee / minMonthlyRevenue 是 Decimal，对 JSON 友好（toString）
  // 但 agreement.monthlyManagementFee 也可能是 Decimal，保留 Prisma 默认行为
  return out as T;
}

// ====== 工具：scope 校验 ======

function assertScopeRead(scope: FranchiseSettlementScope, organizationId: string) {
  if (scope.isHq) return;
  if (!scope.orgIds.includes(organizationId)) {
    throw new FranchiseSettlementError("无权访问该加盟商月结", "FORBIDDEN");
  }
}

// ====== 算法：月度营收聚合 ======

export interface MonthlyRevenue {
  grossRevenueCents: number;
  netRevenueCents: number;
  tuitionRevenueCents: number;
  textbookRevenueCents: number;
  refundAmountCents: number;
  paidOrderCount: number;
  refundCount: number;
}

export async function computeMonthlyRevenue(
  organizationId: string,
  periodMonth: string,
): Promise<MonthlyRevenue> {
  const { start, end } = periodMonthRange(periodMonth);

  // 1) 当月已到账 Payment（status=10）—— 同时拿 order.id 用于第 2 步拆分
  const payments = await prisma.payment.findMany({
    where: {
      status: 10,
      successTime: { gte: start, lt: end },
      order: { organizationId },
    },
    select: { price: true, orderId: true },
  });
  const grossRevenueCents = payments.reduce((s, p) => s + p.price, 0);
  const orderIds = Array.from(new Set(payments.map((p) => p.orderId).filter((v): v is string => !!v)));

  // 2) 这批 Order 的 OrderItemPeriod 累加 tuition / textbookPaid
  let tuitionRevenueCents = 0;
  let textbookRevenueCents = 0;
  if (orderIds.length > 0) {
    const periods = await prisma.orderItemPeriod.findMany({
      where: { orderItem: { orderId: { in: orderIds } } },
      select: { tuition: true, textbookPaid: true },
    });
    for (const p of periods) {
      tuitionRevenueCents += p.tuition;
      textbookRevenueCents += p.textbookPaid;
    }
  }

  // 3) 当月退款（按 approvedAt 月份冲减 net）
  const refunds = await prisma.refund.findMany({
    where: {
      approvalStatus: 1,
      approvedAt: { gte: start, lt: end },
      organizationId,
    },
    select: { refundPrice: true },
  });
  const refundAmountCents = refunds.reduce((s, r) => s + r.refundPrice, 0);
  const netRevenueCents = Math.max(0, grossRevenueCents - refundAmountCents);

  return {
    grossRevenueCents,
    netRevenueCents,
    tuitionRevenueCents,
    textbookRevenueCents,
    refundAmountCents,
    paidOrderCount: orderIds.length,
    refundCount: refunds.length,
  };
}

// ====== 算法：分润计算 ======

export interface RoyaltyBreakdown {
  baseCents: number;
  royaltyAmountCents: number;
  managementFeeCents: number;
  totalPayableCents: number;
  appliedFloor: boolean; // 是否走了保底
}

export function computeRoyalty(
  rev: MonthlyRevenue,
  agreement: {
    royaltyRate: number; // 0-1（外部已 Number(...)）
    royaltyBase: string; // gross_revenue / net_revenue / tuition_only
    monthlyManagementFee: number; // cents
    minMonthlyRevenue: number | null; // cents 或 null
  },
): RoyaltyBreakdown {
  // 1) 选底数
  let baseCents: number;
  switch (agreement.royaltyBase) {
    case "gross_revenue": baseCents = rev.grossRevenueCents; break;
    case "net_revenue":   baseCents = rev.netRevenueCents;   break;
    case "tuition_only":  baseCents = rev.tuitionRevenueCents; break;
    default: throw new FranchiseSettlementError(`未知 royaltyBase=${agreement.royaltyBase}`, "VALIDATION_ERROR");
  }

  // 2) 保底（按 grossRevenue 是否不达保底来判定；不达标时把 base 拉到保底值）
  let appliedFloor = false;
  if (agreement.minMonthlyRevenue !== null && rev.grossRevenueCents < agreement.minMonthlyRevenue) {
    baseCents = agreement.minMonthlyRevenue;
    appliedFloor = true;
  }

  const royaltyAmountCents = Math.floor(baseCents * agreement.royaltyRate);
  const managementFeeCents = agreement.monthlyManagementFee;
  const totalPayableCents = royaltyAmountCents + managementFeeCents;
  return { baseCents, royaltyAmountCents, managementFeeCents, totalPayableCents, appliedFloor };
}

// ====== 算法：选取当月生效 agreement ======

export async function pickActiveAgreement(organizationId: string, periodMonth: string) {
  const { start, end } = periodMonthRange(periodMonth);
  // 当月任一天 agreement 生效即可；多个候选取 effectiveFrom 最大者（最新签订）
  // monthEnd 是开区间，agreement.effectiveTo >= monthStart 表示截止日不早于本月起
  return prisma.franchiseAgreement.findFirst({
    where: {
      organizationId,
      status: 1,
      effectiveFrom: { lt: end },
      effectiveTo: { gte: start },
    },
    orderBy: { effectiveFrom: "desc" },
  });
}

// ====== 主流程：生成月结 ======

export async function generateSettlement(input: GenerateSettlementInput, scope: FranchiseSettlementScope) {
  assertScopeRead(scope, input.organizationId);
  // M3-A：仅总部财务可生成（super_admin 或 hq_finance；hq_admin/hq_bd 仅可读+代签）
  if (!scope.isHqFinance) throw new FranchiseSettlementError("仅总部财务可生成月结", "FORBIDDEN");

  // 1) 主体必须存在 + type=franchisee
  const org = await prisma.organization.findFirst({
    where: { id: input.organizationId, deletedAt: null },
    select: { id: true, type: true, code: true },
  });
  if (!org) throw new FranchiseSettlementError("加盟商不存在", "NOT_FOUND");
  if (org.type !== "franchisee") throw new FranchiseSettlementError("仅加盟商主体可结算分润", "VALIDATION_ERROR");

  // 2) 当月生效 agreement
  const agreement = await pickActiveAgreement(input.organizationId, input.periodMonth);
  if (!agreement) throw new FranchiseSettlementError("该月份无生效加盟协议", "VALIDATION_ERROR");

  // 3) 幂等 / force 覆盖判定
  const existing = await prisma.franchiseSettlement.findUnique({
    where: { organizationId_periodMonth: { organizationId: input.organizationId, periodMonth: input.periodMonth } },
  });
  if (existing) {
    if (!input.force) throw new FranchiseSettlementError(`该月份月结已生成（status=${existing.status}），如需重新生成请勾选覆盖`, "ALREADY_EXISTS");
    if (existing.status !== 1) throw new FranchiseSettlementError(`月结当前 status=${existing.status}，仅 status=1 待确认 时允许覆盖重算`, "INVALID_STATE");
  }

  // 4) 聚合 + 算分润
  const rev = await computeMonthlyRevenue(input.organizationId, input.periodMonth);
  const breakdown = computeRoyalty(rev, {
    royaltyRate: Number(agreement.royaltyRate),
    royaltyBase: agreement.royaltyBase,
    monthlyManagementFee: Number(agreement.monthlyManagementFee),
    minMonthlyRevenue: agreement.minMonthlyRevenue === null ? null : Number(agreement.minMonthlyRevenue),
  });

  const data = {
    organizationId: input.organizationId,
    agreementId: agreement.id,
    periodMonth: input.periodMonth,
    grossRevenueCents: BigInt(rev.grossRevenueCents),
    netRevenueCents: BigInt(rev.netRevenueCents),
    tuitionRevenueCents: BigInt(rev.tuitionRevenueCents),
    textbookRevenueCents: BigInt(rev.textbookRevenueCents),
    royaltyAmountCents: BigInt(breakdown.royaltyAmountCents),
    managementFeeCents: BigInt(breakdown.managementFeeCents),
    totalPayableCents: BigInt(breakdown.totalPayableCents),
    status: 1 as const,
    generatedAt: new Date(),
  };

  // 5) upsert（覆盖时保留 createdAt）
  const saved = await prisma.franchiseSettlement.upsert({
    where: { organizationId_periodMonth: { organizationId: input.organizationId, periodMonth: input.periodMonth } },
    create: data,
    update: {
      agreementId: data.agreementId,
      grossRevenueCents: data.grossRevenueCents,
      netRevenueCents: data.netRevenueCents,
      tuitionRevenueCents: data.tuitionRevenueCents,
      textbookRevenueCents: data.textbookRevenueCents,
      royaltyAmountCents: data.royaltyAmountCents,
      managementFeeCents: data.managementFeeCents,
      totalPayableCents: data.totalPayableCents,
      generatedAt: data.generatedAt,
      // status 维持原值（应该是 1，否则前面已拒绝）
    },
    include: { organization: { select: { id: true, code: true, name: true, shortName: true } } },
  });

  // 推送加盟商「请确认」站内消息（幂等键：settlement.id；覆盖重算后 id 不变 → 不重推）
  await sendPendingSettlementNotification(saved);

  return toPlain(saved);
}

// ====== 查询 ======

export async function listSettlements(input: ListSettlementsInput, scope: FranchiseSettlementScope) {
  const where: Record<string, unknown> = {};
  if (input.organizationId) {
    assertScopeRead(scope, input.organizationId);
    where.organizationId = input.organizationId;
  } else if (!scope.isHq) {
    // 非 HQ 不传 orgId → 自动限定可见 orgs
    where.organizationId = { in: scope.orgIds.length > 0 ? scope.orgIds : ["__NO_ORG__"] };
  }
  if (input.periodMonth) where.periodMonth = input.periodMonth;
  if (input.status !== undefined) where.status = input.status;

  const skip = (input.page - 1) * input.pageSize;
  const [rows, total] = await Promise.all([
    prisma.franchiseSettlement.findMany({
      where,
      orderBy: [{ periodMonth: "desc" }, { createdAt: "desc" }],
      skip,
      take: input.pageSize,
      include: {
        organization: { select: { id: true, code: true, name: true, type: true } },
        agreement: { select: { id: true, contractNo: true, royaltyRate: true, royaltyBase: true } },
      },
    }),
    prisma.franchiseSettlement.count({ where }),
  ]);
  return { rows: rows.map(toPlain), total, page: input.page, pageSize: input.pageSize };
}

export async function getSettlement(id: string, scope: FranchiseSettlementScope) {
  const row = await prisma.franchiseSettlement.findUnique({
    where: { id },
    include: {
      organization: { select: { id: true, code: true, name: true, type: true } },
      agreement: true,
    },
  });
  if (!row) throw new FranchiseSettlementError("月结记录不存在", "NOT_FOUND");
  assertScopeRead(scope, row.organizationId);
  return toPlain(row);
}

// ====== 状态机：confirm / markPaid / reconcile / dispute / reopen ======

async function loadForAction(id: string, scope: FranchiseSettlementScope) {
  const row = await prisma.franchiseSettlement.findUnique({ where: { id } });
  if (!row) throw new FranchiseSettlementError("月结记录不存在", "NOT_FOUND");
  assertScopeRead(scope, row.organizationId);
  return row;
}

/** 加盟商确认：1 → 2（仅可见 orgIds 的非 HQ 也可；HQ 代签同样允许，便于线下回填） */
export async function confirmSettlement(id: string, scope: FranchiseSettlementScope) {
  const row = await loadForAction(id, scope);
  if (row.status !== 1) throw new FranchiseSettlementError(`仅 status=1 待确认 可确认，当前 status=${row.status}`, "INVALID_STATE");
  const updated = await prisma.franchiseSettlement.update({
    where: { id },
    data: { status: 2, confirmedAt: new Date() },
    include: { organization: { select: { code: true, name: true, shortName: true } } },
  });
  await notifyHqFinance({
    type: "franchise_settlement_confirmed",
    title: settlementNotificationTitle(updated.organization, updated.periodMonth, "月结已确认，等待付款"),
    body: {
      settlementId: updated.id,
      periodMonth: updated.periodMonth,
      organizationName: updated.organization.name,
      totalPayableCents: Number(updated.totalPayableCents),
      link: `/admin/franchise/settlements?id=${updated.id}`,
      actionHint: "请财务安排打款后回「标记已付款」",
    },
    relatedType: "franchise_settlement",
    relatedId: `confirmed:${updated.id}`,
  });
  return toPlain(updated);
}

/** 标记已付款：2 → 3（HQ/加盟商均可，便于双方任一手动登记） */
export async function markPaid(input: MarkPaidInput, scope: FranchiseSettlementScope) {
  const row = await loadForAction(input.id, scope);
  if (row.status !== 2) throw new FranchiseSettlementError(`仅 status=2 已确认 可标记已付款，当前 status=${row.status}`, "INVALID_STATE");
  const updated = await prisma.franchiseSettlement.update({
    where: { id: input.id },
    data: {
      status: 3,
      paidAt: new Date(),
      invoiceNo: input.invoiceNo ?? null,
      invoiceUrl: input.invoiceUrl ?? null,
      remark: input.remark ?? row.remark,
    },
    include: { organization: { select: { code: true, name: true, shortName: true } } },
  });
  await notifyHqFinance({
    type: "franchise_settlement_paid",
    title: settlementNotificationTitle(updated.organization, updated.periodMonth, "月结已付款，等待核销"),
    body: {
      settlementId: updated.id,
      periodMonth: updated.periodMonth,
      organizationName: updated.organization.name,
      totalPayableCents: Number(updated.totalPayableCents),
      invoiceNo: updated.invoiceNo,
      invoiceUrl: updated.invoiceUrl,
      link: `/admin/franchise/settlements?id=${updated.id}`,
      actionHint: "请总部财务核对到账后点击「核销」终结",
    },
    relatedType: "franchise_settlement",
    relatedId: `paid:${updated.id}`,
  });
  return toPlain(updated);
}

/** 已核销：3 → 5（仅 HQ 财务，super_admin 或 hq_finance） */
export async function reconcileSettlement(id: string, scope: FranchiseSettlementScope) {
  if (!scope.isHqFinance) throw new FranchiseSettlementError("仅总部财务可核销月结", "FORBIDDEN");
  const row = await loadForAction(id, scope);
  if (row.status !== 3) throw new FranchiseSettlementError(`仅 status=3 已付款 可核销，当前 status=${row.status}`, "INVALID_STATE");
  const updated = await prisma.franchiseSettlement.update({
    where: { id },
    data: { status: 5 },
  });
  return toPlain(updated);
}

/** 标记争议：1/2/3 → 4（HQ/加盟商均可，备注必填） */
export async function markDispute(input: MarkDisputeInput, scope: FranchiseSettlementScope) {
  const row = await loadForAction(input.id, scope);
  if (![1, 2, 3].includes(row.status)) {
    throw new FranchiseSettlementError(`仅 status∈{1,2,3} 可进入争议态，当前 status=${row.status}`, "INVALID_STATE");
  }
  const updated = await prisma.franchiseSettlement.update({
    where: { id: input.id },
    data: { status: 4, remark: input.remark },
    include: { organization: { select: { code: true, name: true, shortName: true } } },
  });
  await notifyHqFinance({
    type: "franchise_settlement_disputed",
    title: settlementNotificationTitle(updated.organization, updated.periodMonth, "月结被标记争议"),
    body: {
      settlementId: updated.id,
      periodMonth: updated.periodMonth,
      organizationName: updated.organization.name,
      remark: input.remark,
      link: `/admin/franchise/settlements?id=${updated.id}`,
      actionHint: "请总部财务介入核对，处理完成后「重置为待确认」",
    },
    relatedType: "franchise_settlement",
    relatedId: `disputed:${updated.id}`,
  });
  return toPlain(updated);
}

/** 争议态回到待确认：4 → 1（仅 HQ 财务，super_admin 或 hq_finance，便于修订后重发） */
export async function reopenFromDispute(id: string, scope: FranchiseSettlementScope) {
  if (!scope.isHqFinance) throw new FranchiseSettlementError("仅总部财务可重置争议", "FORBIDDEN");
  const row = await loadForAction(id, scope);
  if (row.status !== 4) throw new FranchiseSettlementError(`仅 status=4 争议中 可重置，当前 status=${row.status}`, "INVALID_STATE");
  const updated = await prisma.franchiseSettlement.update({
    where: { id },
    data: { status: 1, confirmedAt: null, paidAt: null },
    include: { organization: { select: { code: true, name: true, shortName: true } } },
  });
  // 多次重置都让加盟商收到通知：先清掉同 settlement 的历史 reopened 通知，再重发
  // Why: reopened 通知需要按同一 settlement 主动重发，否则第二次重置会被幂等逻辑跳过
  // 不加 reopenCount schema 字段，避免引入 migration 节奏
  await prisma.notification.deleteMany({
    where: { type: "franchise_settlement_reopened", relatedId: `reopened:${updated.id}` },
  });
  const rels = await prisma.userOrganization.findMany({
    where: {
      organizationId: updated.organizationId,
      scopeRole: { in: ["franchisee_owner", "franchisee_admin"] },
      user: { status: 1 },
    },
    select: { userId: true },
  });
  const userIds = Array.from(new Set(rels.map((r) => r.userId)));
  if (userIds.length > 0) {
    await prisma.notification.createMany({
      data: userIds.map((uid) => ({
        userId: uid,
        type: "franchise_settlement_reopened",
        title: settlementNotificationTitle(updated.organization, updated.periodMonth, "月结已重置，请重新确认"),
        body: {
          settlementId: updated.id,
          periodMonth: updated.periodMonth,
          organizationName: updated.organization.name,
          link: `/admin/franchise/settlements?id=${updated.id}`,
          actionHint: "争议已处理，请重新核对并确认",
        },
        relatedType: "franchise_settlement",
        relatedId: `reopened:${updated.id}`,
      })),
    });
  }
  return toPlain(updated);
}
