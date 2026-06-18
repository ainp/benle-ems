/**
 * 课时生成共享模块
 * 支付确认后为订单中的课程项创建 ClassHour + ClassHourLedger
 * 被 createOrder / simulatePaymentSuccess / reviewOfflinePayment / handleWechatNotify / handleAlipayNotify 共用
 *
 * 双账户模型(现行体系):
 * - 命中白名单品类 → 按 OrderItemPeriod.season 分账户(春秋/rolling→正规、暑寒→假期),
 *   每个 accountType 建一条 ClassHour(课时数 + 学费按期累加)。
 * - 未命中(历史课程) → 原逻辑,一条 ClassHour,accountType=NULL(走老 courseId FIFO)。
 */

import type { PrismaClient } from "@prisma/client";
import { assertOrgAccess, type OrgScopeInput } from "@/lib/org-scope";
import {
  ACCOUNT_TYPE_LABELS,
  isDualAccountRootCategory,
  resolveRootCategoryId,
  seasonToAccountType,
  type AccountType,
} from "@/lib/account-type";

type TxClient = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

/** 纵深防御：ClassHour where 注入 org 过滤（undefined=系统级不过滤） */
function applyOrgScope<T extends Record<string, unknown>>(where: T, orgScope?: OrgScopeInput): T {
  if (!orgScope || orgScope.orgScopeAll) return where;
  const orgIds = orgScope.orgIds.length > 0 ? orgScope.orgIds : ["__NO_ORG__"];
  return { ...where, organizationId: { in: orgIds } };
}

/**
 * 为已支付订单的课程项生成课时记录和 Ledger
 * @param tx        Prisma 事务客户端
 * @param orderId   订单 ID
 * @param sourceType  来源类型（"order" | "payment"）
 * @param sourceId    来源 ID（orderId 或 paymentId）
 */
export async function generateClassHoursForOrder(
  tx: TxClient,
  orderId: string,
  sourceType: string,
  sourceId: string,
  orgScope?: OrgScopeInput,
) {
  const order = await tx.order.findUnique({
    where: { id: orderId },
    include: { items: { include: { periods: true } } },
  });

  if (!order) return;
  // 纵深防御：传入 orgScope 时校验订单归属 org（防跨 org 触发课时生成）
  if (orgScope && !assertOrgAccess(orgScope, order.organizationId)) {
    throw new Error("无权为该订单生成课时");
  }

  // 防重复：如果该订单已有课时记录则跳过
  const existing = await tx.classHour.count({ where: { orderId } });
  if (existing > 0) return;

  for (const item of order.items) {
    // 商品项无课时，跳过
    if (!item.courseId || !item.skuId) continue;

    // 解析顶级品类（向上追溯一层，与历史逻辑一致）
    const course = await tx.course.findUnique({
      where: { id: item.courseId },
      select: { categoryId: true },
    });
    const rootCategoryId = await resolveRootCategoryId(course?.categoryId, tx);
    const isDual = await isDualAccountRootCategory(rootCategoryId, tx);

    if (!isDual) {
      // ===== 历史课程：原逻辑，一条 ClassHour（accountType=NULL，走老 courseId FIFO）=====
      const unitPrice = item.period > 0 ? Math.round(item.payPrice / item.period) : 0;
      const classHour = await tx.classHour.create({
        data: {
          studentId: order.studentId,
          campusId: order.campusId,
          leadId: order.leadId,
          orderId: order.id,
          orderItemId: item.id,
          courseId: item.courseId,
          rootCategoryId,
          seasonTag: item.seasonTag,
          periodType: 1, // 正价
          period: item.period,
          periodRemains: item.period,
          tuition: item.payPrice,
          tuitionRemains: item.payPrice,
          unitPrice,
        },
      });
      await tx.classHourLedger.create({
        data: {
          classHourId: classHour.id,
          entryType: "PURCHASE",
          delta: item.period,
          balanceAfter: item.period,
          sourceType,
          sourceId,
          description: `购课：${item.courseName} ${item.period}课时`,
        },
      });
      continue;
    }

    // ===== 现行体系：按 period.season 分账户，每个 accountType 一条 ClassHour =====
    // fail-closed（Codex medium）：命中现行品类但无期数据 → 抛错，绝不退回老逻辑生成 accountType=NULL 脏数据
    if (item.periods.length === 0) {
      throw new Error(`现行体系订单项 ${item.id}（${item.courseName}）缺少期数据，无法分配课时账户`);
    }
    // 学费按期实付累加（不含教材；教材按期 textbookRevenueRecognized 单独确认，不进课时账户）
    const byAccount = new Map<AccountType, { hours: number; tuition: number }>();
    for (const p of item.periods) {
      const at = seasonToAccountType(p.season);
      const agg = byAccount.get(at) ?? { hours: 0, tuition: 0 };
      agg.hours += p.periodHours;
      agg.tuition += p.tuition;
      byAccount.set(at, agg);
    }
    for (const [accountType, agg] of byAccount) {
      if (agg.hours <= 0) continue;
      const unitPrice = Math.round(agg.tuition / agg.hours);
      const classHour = await tx.classHour.create({
        data: {
          studentId: order.studentId,
          campusId: order.campusId,
          leadId: order.leadId,
          orderId: order.id,
          orderItemId: item.id,
          courseId: item.courseId,
          rootCategoryId,
          seasonTag: item.seasonTag,
          periodType: 1,
          period: agg.hours,
          periodRemains: agg.hours,
          tuition: agg.tuition,
          tuitionRemains: agg.tuition,
          unitPrice,
          accountType,
        },
      });
      await tx.classHourLedger.create({
        data: {
          classHourId: classHour.id,
          entryType: "PURCHASE",
          delta: agg.hours,
          balanceAfter: agg.hours,
          sourceType,
          sourceId,
          description: `购课：${item.courseName} ${ACCOUNT_TYPE_LABELS[accountType]} ${agg.hours}课时`,
        },
      });
    }
  }
}

/**
 * 回收未消耗 ClassHour + 对应 Ledger
 *
 * 守卫：发现任一节 periodRemains < period（已消耗）→ 抛错，调用方需走退款流程。
 * 用于：reviewOfflinePayment reject / closeReconcileLost / approveApprovalRejectedRefund /
 *      approveReconcileMismatchRefund 等需要"硬回收"的场景。
 */
export async function recycleUnconsumedClassHours(
  tx: TxClient,
  orderId: string,
  errorContext: string,
  orgScope?: OrgScopeInput,
): Promise<{ recycled: number; ids: string[] }> {
  const classHours = await tx.classHour.findMany({
    where: applyOrgScope({ orderId }, orgScope),
    select: { id: true, period: true, periodRemains: true },
  });
  const consumed = classHours.filter((ch) => ch.periodRemains < ch.period);
  if (consumed.length > 0) {
    throw new Error(`订单已消耗课时（${consumed.length} 节），无法${errorContext}`);
  }
  if (classHours.length === 0) return { recycled: 0, ids: [] };
  const ids = classHours.map((ch) => ch.id);
  await tx.classHourLedger.deleteMany({ where: { classHourId: { in: ids } } });
  const del = await tx.classHour.deleteMany({ where: { id: { in: ids } } });
  return { recycled: del.count, ids };
}
