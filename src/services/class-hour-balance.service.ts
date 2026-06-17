/**
 * ClassHourBalanceService — 课时余额统一服务
 *
 * 设计原则：
 * - ClassHour 是单一真相源：一个学生×课程可有多条 ClassHour（每个订单一条）
 * - FIFO 顺序：createdAt asc（先买先扣，退款同向）
 * - 跨多条记录扣减/退款，天然支持多订单不同单价
 * - 所有变更必走 ClassHourLedger 审计日志
 */

import { Prisma, type PrismaClient } from "@prisma/client";
import { SEASONALITY, type DeliveryMode } from "@/lib/course-mode";
import type { AccountType } from "@/lib/account-type";
import type { OrgScopeInput } from "@/lib/org-scope";

type TxClient = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];
type Client = TxClient | PrismaClient;

/**
 * 账户键 where 片段(双账户模型):
 * - 现行体系(accountType 非空)→ 按 (rootCategoryId, accountType) 聚合,跨 courseId 池化(正规/假期各一池)
 * - 历史(accountType 空)→ 按 courseId(原逻辑,一行不变)
 */
export function buildAccountWhere(p: {
  courseId?: string | null;
  rootCategoryId?: string | null;
  accountType?: AccountType | null;
}): Record<string, unknown> {
  if (p.accountType) {
    if (!p.rootCategoryId) {
      throw new Error("[dual-account] 现行体系账户键缺少 rootCategoryId（accountType 非空时必填，防跨品类误扣）");
    }
    return { rootCategoryId: p.rootCategoryId, accountType: p.accountType };
  }
  return { courseId: p.courseId ?? undefined };
}

/**
 * 纵深防御：给 ClassHour where 注入 organizationId 过滤。
 * orgScope 未传（undefined）= 系统级，不过滤——兼容 cron / 订单流 / 已在调用方守卫 org 的入口（如考勤 v6）。
 * 传入且 !orgScopeAll = fail-closed 强制（orgIds=[] 拼 ["__NO_ORG__"] 必返 0 行）。
 */
function applyOrgScope<T extends Record<string, unknown>>(where: T, orgScope?: OrgScopeInput): T {
  if (!orgScope || orgScope.orgScopeAll) return where;
  const orgIds = orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"];
  return { ...where, organizationId: { in: orgIds } };
}

export type BalanceSummary = {
  totalPeriod: number;
  totalRemains: number;
  totalTuition: number;
  totalTuitionRemains: number;
  records: Array<{
    id: string;
    period: number;
    periodRemains: number;
    tuition: number;
    tuitionRemains: number;
    unitPrice: number;
    createdAt: Date;
  }>;
};

export type DeductResult = {
  totalDeducted: number;
  totalTuitionDeducted: number;
  snapPeriodRemainsBefore: number;
  snapTuitionRemainsBefore: number;
  affected: Array<{ classHourId: string; periods: number; tuition: number }>;
};

export type RefundPlanItem = {
  classHourId: string;
  periods: number;
  unitPrice: number;
  amount: number;
};

export type RefundQuote = {
  refundAmount: number;
  refundPeriods: number;
  plan: RefundPlanItem[];
};

/** 按交付模式分桶的余额（rolling / seasonal 各算一桶） */
export type DeliveryModeBalance = Record<DeliveryMode, { totalRemains: number; totalTuitionRemains: number }>;

/**
 * 学生某课程的余额按 sku.seasonality 分桶（rolling / seasonal）
 * 孤儿 ClassHour（orderItemId=null）兜底归 seasonal 桶（保守策略，避免漏报）
 */
export async function getBalanceByDeliveryMode(
  client: Client,
  studentId: string,
  courseId: string | null,
  orgScope?: OrgScopeInput,
): Promise<DeliveryModeBalance> {
  const records = await client.classHour.findMany({
    where: applyOrgScope({ studentId, courseId: courseId ?? undefined, deprecated: false }, orgScope),
    select: {
      periodRemains: true,
      tuitionRemains: true,
      orderItem: { select: { sku: { select: { seasonality: true } } } },
    },
  });

  const result: DeliveryModeBalance = {
    [SEASONALITY.ROLLING]: { totalRemains: 0, totalTuitionRemains: 0 },
    [SEASONALITY.SEASONAL]: { totalRemains: 0, totalTuitionRemains: 0 },
  };
  for (const r of records) {
    const mode: DeliveryMode = r.orderItem?.sku?.seasonality === SEASONALITY.ROLLING ? SEASONALITY.ROLLING : SEASONALITY.SEASONAL;
    result[mode].totalRemains += r.periodRemains;
    result[mode].totalTuitionRemains += r.tuitionRemains;
  }
  return result;
}

/** 余额桶（低课时通知分桶用）：现行体系按账户(regular/holiday)、历史按形态(rolling/seasonal） */
export type BalanceBucket = { key: string; label: string; totalRemains: number };

const BALANCE_BUCKET_LABEL: Record<string, string> = {
  [SEASONALITY.ROLLING]: "滚动班",
  [SEASONALITY.SEASONAL]: "春秋寒暑班",
  regular: "正规课",
  holiday: "假期课",
};

/**
 * 统一余额分桶（低课时提醒用）：
 * - 现行体系(source.accountType 非空)→ 按 (studentId, rootCategoryId, accountType) 账户池聚合,返回单桶
 *   （现行班级 courseId=null，必须按账户键查；按 courseId 查会漏掉同账户其他子课程的课时 → 口径偏小）
 * - 历史(accountType 空)→ 按 courseId + sku.seasonality 分 rolling/seasonal 双桶（原逻辑）
 */
export async function getBalanceBuckets(
  client: Client,
  studentId: string,
  source: { courseId: string | null; accountType?: AccountType | null; rootCategoryId?: string | null },
  orgScope?: OrgScopeInput,
): Promise<BalanceBucket[]> {
  if (source.accountType) {
    const agg = await client.classHour.aggregate({
      where: applyOrgScope({
        studentId,
        rootCategoryId: source.rootCategoryId ?? undefined,
        accountType: source.accountType,
        deprecated: false,
      }, orgScope),
      _sum: { periodRemains: true },
    });
    return [{ key: source.accountType, label: BALANCE_BUCKET_LABEL[source.accountType] ?? source.accountType, totalRemains: agg._sum.periodRemains ?? 0 }];
  }
  const dm = await getBalanceByDeliveryMode(client, studentId, source.courseId, orgScope);
  return [
    { key: SEASONALITY.ROLLING, label: BALANCE_BUCKET_LABEL[SEASONALITY.ROLLING], totalRemains: dm[SEASONALITY.ROLLING].totalRemains },
    { key: SEASONALITY.SEASONAL, label: BALANCE_BUCKET_LABEL[SEASONALITY.SEASONAL], totalRemains: dm[SEASONALITY.SEASONAL].totalRemains },
  ];
}

/** 查询学生某课程的总余额 + 各记录明细（FIFO 排序） */
export async function getBalance(
  client: Client,
  studentId: string,
  courseId: string | null,
  orgScope?: OrgScopeInput,
  accountKey?: { rootCategoryId?: string | null; accountType?: AccountType | null },
): Promise<BalanceSummary> {
  const where: Prisma.ClassHourWhereInput = applyOrgScope({
    studentId,
    ...(accountKey?.accountType
      ? buildAccountWhere({ rootCategoryId: accountKey.rootCategoryId, accountType: accountKey.accountType })
      : { courseId: courseId ?? undefined }),
    deprecated: false,
  }, orgScope);
  const records = await client.classHour.findMany({
    where,
    orderBy: { createdAt: "asc" },
    select: {
      id: true,
      period: true,
      periodRemains: true,
      tuition: true,
      tuitionRemains: true,
      unitPrice: true,
      createdAt: true,
    },
  });
  return {
    totalPeriod: records.reduce((s, r) => s + r.period, 0),
    totalRemains: records.reduce((s, r) => s + r.periodRemains, 0),
    totalTuition: records.reduce((s, r) => s + r.tuition, 0),
    totalTuitionRemains: records.reduce((s, r) => s + r.tuitionRemains, 0),
    records,
  };
}

/** 检查余额是否足够扣减 */
export async function check(
  client: Client,
  studentId: string,
  courseId: string | null,
  requiredPeriods: number,
  orgScope?: OrgScopeInput,
  accountKey?: { rootCategoryId?: string | null; accountType?: AccountType | null },
): Promise<boolean> {
  const { totalRemains } = await getBalance(client, studentId, courseId, orgScope, accountKey);
  return totalRemains >= requiredPeriods;
}

/**
 * FIFO 扣减课时（跨多条 ClassHour）
 * - 按 createdAt asc 顺序扣减，扣完一条继续下一条
 * - 写 Ledger（entryType 可配置）
 * - 返回扣减前总余额（供 Attendance.snap 字段使用）
 *
 * @throws 余额不足时抛错（除非 allowPartial=true）
 */
export async function deduct(
  tx: TxClient,
  params: {
    studentId: string;
    courseId: string | null;
    periods: number;
    entryType: "ATTENDANCE" | "ADJUST_DEDUCT" | "TRANSFER_OUT" | "REFUND" | "CORRECTION";
    sourceType: string;
    sourceId: string;
    description?: string;
    operatorId?: string;
    allowPartial?: boolean;
    /** 现行体系账户键:传 accountType(+rootCategoryId)则按账户池 FIFO;不传则按 courseId(历史) */
    rootCategoryId?: string | null;
    accountType?: AccountType | null;
    /** 纵深防御：传入则强制只扣可见 org 的 ClassHour（fail-closed）；不传=系统级 */
    orgScope?: OrgScopeInput;
  },
): Promise<DeductResult> {
  const { studentId, courseId, periods, entryType, sourceType, sourceId, description, operatorId, allowPartial, rootCategoryId, accountType, orgScope } = params;

  if (periods <= 0) {
    return {
      totalDeducted: 0,
      totalTuitionDeducted: 0,
      snapPeriodRemainsBefore: 0,
      snapTuitionRemainsBefore: 0,
      affected: [],
    };
  }

  const records = await tx.classHour.findMany({
    where: applyOrgScope({
      studentId,
      ...buildAccountWhere({ courseId, rootCategoryId, accountType }),
      deprecated: false,
      periodRemains: { gt: 0 },
    }, orgScope),
    orderBy: { createdAt: "asc" },
  });

  const snapPeriodRemainsBefore = records.reduce((s, r) => s + r.periodRemains, 0);
  const snapTuitionRemainsBefore = records.reduce((s, r) => s + r.tuitionRemains, 0);

  if (!allowPartial && snapPeriodRemainsBefore < periods) {
    throw new Error(`课时余额不足：剩余 ${snapPeriodRemainsBefore}，需扣 ${periods}`);
  }

  let remaining = Math.min(periods, snapPeriodRemainsBefore);
  let totalDeducted = 0;
  let totalTuitionDeducted = 0;
  const affected: DeductResult["affected"] = [];

  for (const ch of records) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, ch.periodRemains);
    if (take <= 0) continue;

    const tuitionDeduct = Math.min(ch.unitPrice * take, ch.tuitionRemains);

    await tx.classHour.update({
      where: { id: ch.id },
      data: {
        periodRemains: { decrement: take },
        tuitionRemains: { decrement: tuitionDeduct },
      },
    });

    await tx.classHourLedger.create({
      data: {
        classHourId: ch.id,
        entryType,
        delta: -take,
        balanceAfter: ch.periodRemains - take,
        sourceType,
        sourceId,
        description,
        operatorId,
      },
    });

    // Phase 4：按期消耗 → 首次消耗确认教材收入（仅限真实上课扣课时）
    if (ch.orderItemId && entryType === "ATTENDANCE") {
      await consumePeriodsForOrderItem(tx, ch.orderItemId, take);
    }

    affected.push({ classHourId: ch.id, periods: take, tuition: tuitionDeduct });
    totalDeducted += take;
    totalTuitionDeducted += tuitionDeduct;
    remaining -= take;
  }

  return {
    totalDeducted,
    totalTuitionDeducted,
    snapPeriodRemainsBefore,
    snapTuitionRemainsBefore,
    affected,
  };
}

/**
 * 按 sourceType+sourceId 反查原扣减 Ledger，逐条回滚（credit 回课时）
 * 用于考勤撤销/修改：找回同一 source 所有 ATTENDANCE 扣减记录，写 CORRECTION Ledger
 */
export async function credit(
  tx: TxClient,
  params: {
    sourceType: string;
    sourceId: string;
    originalEntryType?: "ATTENDANCE" | "ADJUST_DEDUCT" | "TRANSFER_OUT" | "REFUND";
    description?: string;
    operatorId?: string;
    /** 纵深防御：传入则只回滚可见 org 的 ClassHour（跨 org 记录自然跳过）；不传=系统级 */
    orgScope?: OrgScopeInput;
  },
): Promise<{ totalCredited: number; totalTuitionCredited: number; affected: Array<{ classHourId: string; periods: number }> }> {
  const { sourceType, sourceId, originalEntryType, description, operatorId, orgScope } = params;

  const ledgerWhere: Prisma.ClassHourLedgerWhereInput = {
    sourceType,
    sourceId,
    delta: { lt: 0 },
  };
  if (originalEntryType) ledgerWhere.entryType = originalEntryType;

  const originalEntries = await tx.classHourLedger.findMany({
    where: ledgerWhere,
    orderBy: { createdAt: "asc" },
  });

  let totalCredited = 0;
  let totalTuitionCredited = 0;
  const affected: Array<{ classHourId: string; periods: number }> = [];

  for (const entry of originalEntries) {
    const back = -entry.delta;
    if (back <= 0) continue;

    const ch = await tx.classHour.findFirst({ where: applyOrgScope({ id: entry.classHourId }, orgScope) });
    if (!ch) continue;

    const tuitionBack = ch.unitPrice * back;
    await tx.classHour.update({
      where: { id: ch.id },
      data: {
        periodRemains: { increment: back },
        tuitionRemains: { increment: tuitionBack },
      },
    });

    await tx.classHourLedger.create({
      data: {
        classHourId: ch.id,
        entryType: "CORRECTION",
        delta: back,
        balanceAfter: ch.periodRemains + back,
        sourceType,
        sourceId,
        description,
        operatorId,
      },
    });

    // Phase 4：反向扣减 OrderItemPeriod.consumedHours（仅限考勤撤销/修改；保守策略：不撤销已确认的教材收入）
    if (ch.orderItemId && originalEntryType === "ATTENDANCE") {
      await revertPeriodsForOrderItem(tx, ch.orderItemId, back);
    }

    affected.push({ classHourId: ch.id, periods: back });
    totalCredited += back;
    totalTuitionCredited += tuitionBack;
  }

  return { totalCredited, totalTuitionCredited, affected };
}

/**
 * 退款计算（只读预览，不改数据）
 * FIFO createdAt asc：先退最早订单的剩余课时
 * 跨多条 ClassHour 时按各自 unitPrice 精确计算退款金额
 */
export async function calculateRefund(
  client: Client,
  studentId: string,
  courseId: string | null,
  refundPeriods: number,
): Promise<RefundQuote> {
  if (refundPeriods <= 0) {
    return { refundAmount: 0, refundPeriods: 0, plan: [] };
  }

  const records = await client.classHour.findMany({
    where: {
      studentId,
      courseId: courseId ?? undefined,
      deprecated: false,
      periodRemains: { gt: 0 },
    },
    orderBy: { createdAt: "asc" },
  });

  let remaining = refundPeriods;
  let refundAmount = 0;
  const plan: RefundPlanItem[] = [];

  for (const ch of records) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, ch.periodRemains);
    const amount = Math.min(take * ch.unitPrice, ch.tuitionRemains);
    plan.push({ classHourId: ch.id, periods: take, unitPrice: ch.unitPrice, amount });
    refundAmount += amount;
    remaining -= take;
  }

  if (remaining > 0) {
    throw new Error(`可退课时不足：申请退 ${refundPeriods}，剩余 ${refundPeriods - remaining}`);
  }

  return { refundAmount, refundPeriods, plan };
}

/**
 * 执行退款扣减（事务内）
 * 按 calculateRefund 返回的 plan 逐条扣减 + 写 REFUND Ledger
 */
export async function executeRefund(
  tx: TxClient,
  plan: RefundPlanItem[],
  params: {
    sourceType: string;
    sourceId: string;
    description?: string;
    operatorId?: string;
  },
): Promise<{ totalPeriods: number; totalAmount: number }> {
  let totalPeriods = 0;
  let totalAmount = 0;

  for (const item of plan) {
    const ch = await tx.classHour.findUnique({ where: { id: item.classHourId } });
    if (!ch) throw new Error(`ClassHour ${item.classHourId} 不存在`);
    if (ch.periodRemains < item.periods) {
      throw new Error(`ClassHour ${item.classHourId} 余额不足：剩余 ${ch.periodRemains}，需扣 ${item.periods}`);
    }

    const actualAmount = Math.min(item.amount, ch.tuitionRemains);

    await tx.classHour.update({
      where: { id: ch.id },
      data: {
        periodRemains: { decrement: item.periods },
        tuitionRemains: { decrement: actualAmount },
      },
    });

    await tx.classHourLedger.create({
      data: {
        classHourId: ch.id,
        entryType: "REFUND",
        delta: -item.periods,
        balanceAfter: ch.periodRemains - item.periods,
        sourceType: params.sourceType,
        sourceId: params.sourceId,
        description: params.description,
        operatorId: params.operatorId,
      },
    });

    totalPeriods += item.periods;
    totalAmount += actualAmount;
  }

  return { totalPeriods, totalAmount };
}

// ========================================================================
// 财务统计：预收入 / 真实收入 / 教材收入
// ========================================================================

export type RevenueFilters = {
  campusId?: string;
  studentId?: string;
  courseId?: string;
  /** 用于"已确认收入"按时间范围过滤（基于 Ledger.createdAt） */
  dateFrom?: Date;
  dateTo?: Date;
  /** M2.2-ii 加盟模式：可选；未传则系统级（orgScopeAll=true）兼容 cron 与原 baseline。报表调用方应显式传 */
  orgScope?: OrgScopeInput;
};

/**
 * 预收入（Deferred / Unearned Revenue）
 * = 所有未作废 ClassHour 的 tuitionRemains 之和
 * = 已收款但尚未通过考勤消耗的课时费
 * 注：此指标是时点快照，不支持时间范围过滤
 */
export async function getDeferredRevenue(
  client: Client,
  filters: RevenueFilters = {},
): Promise<number> {
  const { campusId, studentId, courseId } = filters;
  const result = await client.classHour.aggregate({
    where: {
      deprecated: false,
      ...(campusId ? { campusId } : {}),
      ...(studentId ? { studentId } : {}),
      ...(courseId ? { courseId } : {}),
    },
    _sum: { tuitionRemains: true },
  });
  return result._sum.tuitionRemains ?? 0;
}

/**
 * 真实收入（Earned Revenue）
 * = 通过 Ledger(entryType=ATTENDANCE) 聚合已消耗课时对应的学费
 * = Σ(|delta| × classHour.unitPrice)
 * 支持时间范围过滤（按 Ledger.createdAt）
 *
 * 实现：先按过滤条件找 Ledger，再 join classHour 拿 unitPrice。
 * 由于 Prisma groupBy 不支持 join 聚合，这里走原生查询。
 */
export async function getEarnedRevenue(
  client: Client,
  filters: RevenueFilters = {},
): Promise<number> {
  const { campusId, studentId, courseId, dateFrom, dateTo, orgScope } = filters;

  const conditions: Prisma.Sql[] = [
    Prisma.sql`l."entryType" = 'ATTENDANCE'::"LedgerEntryType"`,
    Prisma.sql`l.delta < 0`,
    Prisma.sql`ch.deprecated = false`,
  ];
  if (campusId) conditions.push(Prisma.sql`ch."campusId" = ${campusId}`);
  if (studentId) conditions.push(Prisma.sql`ch."studentId" = ${studentId}`);
  if (courseId) conditions.push(Prisma.sql`ch."courseId" = ${courseId}`);
  if (dateFrom) conditions.push(Prisma.sql`l."createdAt" >= ${dateFrom}`);
  if (dateTo) conditions.push(Prisma.sql`l."createdAt" <= ${dateTo}`);
  // M2.2-ii：orgScope 未传 = 系统级（兼容 cron），传则按 ctx 限制
  if (orgScope && !orgScope.orgScopeAll) {
    const ids = orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"];
    conditions.push(Prisma.sql`ch."organizationId" IN (${Prisma.join(ids)})`);
  }

  const whereClause = Prisma.join(conditions, " AND ");

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = await (client as any).$queryRaw<Array<{ earned: bigint | null }>>`
    SELECT COALESCE(SUM((-l.delta) * ch."unitPrice"), 0)::bigint AS earned
    FROM class_hour_ledger l
    INNER JOIN class_hours ch ON ch.id = l."classHourId"
    WHERE ${whereClause}
  `;
  const earned = rows[0]?.earned;
  return earned == null ? 0 : Number(earned);
}

/**
 * 教材收入（Goods Revenue）
 * = 已支付订单中非课程项的 payPrice 合计
 * 教材一经售出即确认为收入（不参与退款、不参与课时消耗）
 */
export async function getGoodsRevenue(
  client: Client,
  filters: RevenueFilters = {},
): Promise<number> {
  const { campusId, dateFrom, dateTo } = filters;
  const result = await client.orderItem.aggregate({
    where: {
      goodsId: { not: null },
      order: {
        status: { in: [10, 20] },
        deletedAt: null,
        ...(campusId ? { campusId } : {}),
        ...(dateFrom || dateTo
          ? {
              payTime: {
                ...(dateFrom ? { gte: dateFrom } : {}),
                ...(dateTo ? { lte: dateTo } : {}),
              },
            }
          : {}),
      },
    },
    _sum: { payPrice: true },
  });
  return result._sum.payPrice ?? 0;
}

// ========================================================================
// Phase 4：OrderItemPeriod 按期消耗
// ========================================================================

/**
 * 扣课时 → 按期消耗。
 * 按 seqNo 升序累加 consumedHours（每期从 0 填到 periodHours）。
 * 某期首次从 0 变 > 0 时，一次性确认该期教材收入：
 *   - textbookRevenueRecognized = true
 *   - textbookRecognizedAt = now
 * （教材已免 / textbookOriginalPrice = 0 的期也会被标记，但金额上不影响任何收入统计）
 */
export async function consumePeriodsForOrderItem(
  tx: TxClient,
  orderItemId: string,
  take: number,
) {
  if (take <= 0) return;
  const periods = await tx.orderItemPeriod.findMany({
    where: { orderItemId },
    orderBy: { seqNo: "asc" },
  });
  let remaining = take;
  for (const p of periods) {
    if (remaining <= 0) break;
    const room = p.periodHours - p.consumedHours;
    if (room <= 0) continue;
    const consumed = Math.min(room, remaining);
    const wasZero = p.consumedHours === 0;
    const dataUpdate: Prisma.OrderItemPeriodUpdateInput = {
      consumedHours: { increment: consumed },
    };
    if (wasZero && !p.textbookRevenueRecognized) {
      dataUpdate.textbookRevenueRecognized = true;
      dataUpdate.textbookRecognizedAt = new Date();
    }
    await tx.orderItemPeriod.update({ where: { id: p.id }, data: dataUpdate });
    remaining -= consumed;
  }
}

/**
 * 扣课时撤销 / 考勤回滚 → 从最后一期倒着减 consumedHours。
 * 保守策略：textbookRevenueRecognized 一经确认不撤销（教材售卖语义上不会"未卖"）。
 * 仅将 consumedHours 回退，保持按期消耗进度与 ClassHour 一致。
 */
export async function revertPeriodsForOrderItem(
  tx: TxClient,
  orderItemId: string,
  back: number,
) {
  if (back <= 0) return;
  const periods = await tx.orderItemPeriod.findMany({
    where: { orderItemId },
    orderBy: { seqNo: "desc" },
  });
  let remaining = back;
  for (const p of periods) {
    if (remaining <= 0) break;
    if (p.consumedHours <= 0) continue;
    const removeQty = Math.min(p.consumedHours, remaining);
    await tx.orderItemPeriod.update({
      where: { id: p.id },
      data: { consumedHours: { decrement: removeQty } },
    });
    remaining -= removeQty;
  }
}
