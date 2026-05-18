/**
 * W2.2 月度对账 + W2.3 退款分析 service。
 *
 * 数据源：
 * - 月度对账：Payment.status=10（已支付到账）按 successTime 时间过滤
 *   campusId 过滤通过 OR (order.campusId / deposit.campusId)
 * - 退款分析：Refund 按 createdAt 时间过滤，refundType 7 类（lessons #134 #136）
 *
 * 漏斗口径（plan_reports.md §5.1 退款分析）：
 *   applied   = 全部 Refund（approvalStatus∈{0,1,2}）
 *   approved  = approvalStatus=1
 *   executed  = status=10（已打款；现金类退款建账即视作 executed）
 */

import { prisma } from "@/lib/prisma";
import type { FinanceFilters } from "./report-finance-revenue.service";

// ============== 月度对账 ==============

export interface MonthlyByMethodRow {
  payMethod: string;
  subChannel: string | null;
  count: number;
  amount: number;
}

export interface MonthlyByDayRow {
  date: string;
  offline: number;
  wechat: number;
  alipay: number;
  total: number;
}

export interface MonthlyReconcileResult {
  byMethod: MonthlyByMethodRow[];
  byDay: MonthlyByDayRow[];
  total: { count: number; amount: number };
}

export async function getMonthlyReconcile(filters: FinanceFilters): Promise<MonthlyReconcileResult> {
  const { range, campusId } = filters;
  const where: Record<string, unknown> = {
    status: 10,
    successTime: { gte: range.from, lte: range.to },
  };
  if (campusId) {
    where.OR = [{ order: { campusId } }, { deposit: { campusId } }];
  }

  const payments = await prisma.payment.findMany({
    where,
    select: { payMethod: true, subChannel: true, price: true, successTime: true },
  });

  const methodMap: Record<string, MonthlyByMethodRow> = {};
  const dayMap: Record<string, MonthlyByDayRow> = {};
  let totalCount = 0;
  let totalAmount = 0;

  for (const p of payments) {
    const pm = p.payMethod ?? "unknown";
    const sc = p.subChannel;
    const key = `${pm}|${sc ?? ""}`;
    if (!methodMap[key]) methodMap[key] = { payMethod: pm, subChannel: sc, count: 0, amount: 0 };
    methodMap[key].count++;
    methodMap[key].amount += p.price;

    const day = p.successTime?.toISOString().slice(0, 10) ?? "unknown";
    if (!dayMap[day]) dayMap[day] = { date: day, offline: 0, wechat: 0, alipay: 0, total: 0 };
    if (pm === "offline") dayMap[day].offline += p.price;
    else if (pm === "wechat") dayMap[day].wechat += p.price;
    else if (pm === "alipay") dayMap[day].alipay += p.price;
    dayMap[day].total += p.price;

    totalCount++;
    totalAmount += p.price;
  }

  return {
    byMethod: Object.values(methodMap).sort((a, b) => b.amount - a.amount),
    byDay: Object.values(dayMap).sort((a, b) => a.date.localeCompare(b.date)),
    total: { count: totalCount, amount: totalAmount },
  };
}

// ============== 退款分析 ==============

export const REFUND_TYPE_LABEL: Record<number, string> = {
  0: "金额直退",
  1: "按课时 FIFO",
  2: "按期退",
  3: "整单退",
  4: "转期差价",
  5: "审批拒退",
  6: "对账金额不符",
};

export interface RefundByTypeRow {
  refundType: number;
  label: string;
  appliedCount: number;
  appliedAmount: number;
  approvedCount: number;
  approvedAmount: number;
  executedCount: number;
  executedAmount: number;
}

export interface RefundAnalysisResult {
  byType: RefundByTypeRow[];
  funnel: { applied: number; approved: number; executed: number };
  total: { count: number; amount: number };
}

export async function getRefundAnalysis(filters: FinanceFilters): Promise<RefundAnalysisResult> {
  const { range, campusId } = filters;
  const where: Record<string, unknown> = {
    createdAt: { gte: range.from, lte: range.to },
  };
  if (campusId) where.campusId = campusId;

  const refunds = await prisma.refund.findMany({
    where,
    select: { refundType: true, refundPrice: true, approvalStatus: true, status: true },
  });

  const byTypeMap: Record<number, RefundByTypeRow> = {};
  let appliedTotal = 0;
  let approvedTotal = 0;
  let executedTotal = 0;
  let totalAmount = 0;

  for (const r of refunds) {
    if (!byTypeMap[r.refundType]) {
      byTypeMap[r.refundType] = {
        refundType: r.refundType,
        label: REFUND_TYPE_LABEL[r.refundType] ?? `类型 ${r.refundType}`,
        appliedCount: 0, appliedAmount: 0,
        approvedCount: 0, approvedAmount: 0,
        executedCount: 0, executedAmount: 0,
      };
    }
    const row = byTypeMap[r.refundType];
    row.appliedCount++;
    row.appliedAmount += r.refundPrice;
    appliedTotal++;
    totalAmount += r.refundPrice;

    if (r.approvalStatus === 1) {
      row.approvedCount++;
      row.approvedAmount += r.refundPrice;
      approvedTotal++;
    }
    if (r.status === 10) {
      row.executedCount++;
      row.executedAmount += r.refundPrice;
      executedTotal++;
    }
  }

  return {
    byType: Object.values(byTypeMap).sort((a, b) => a.refundType - b.refundType),
    funnel: { applied: appliedTotal, approved: approvedTotal, executed: executedTotal },
    total: { count: appliedTotal, amount: totalAmount },
  };
}
