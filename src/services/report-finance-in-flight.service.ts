/**
 * W2.4 在途资金看板 service（plan_reports.md §5.1）。
 *
 * 数据源：Order.status=5（已支付待对账，T+1 结算中，lessons #127）。
 * 滞留 > 3 天给前端红灯告警。
 */

import { prisma } from "@/lib/prisma";

export interface InFlightDetailRow {
  orderId: string;
  orderNo: string;
  studentName: string | null;
  campusId: string;
  campusName: string;
  payPrice: number;
  payMethod: string | null;
  subChannel: string | null;
  payTime: Date | null;
  createdAt: Date;
  agingDays: number;
}

export interface InFlightSummary {
  total: { count: number; amount: number };
  byMethod: Record<string, { count: number; amount: number; oldestPayTime: string | null }>;
  alertCount: number;
}

const AGING_ALERT_DAYS = 3;

export async function getInFlight(campusId?: string): Promise<{ summary: InFlightSummary; details: InFlightDetailRow[] }> {
  const where: Record<string, unknown> = { status: 5, deletedAt: null };
  if (campusId) where.campusId = campusId;

  const orders = await prisma.order.findMany({
    where,
    select: {
      id: true,
      no: true,
      payPrice: true,
      createdAt: true,
      payTime: true,
      campusId: true,
      student: { select: { name: true } },
      campus: { select: { name: true } },
      payment: { select: { payMethod: true, subChannel: true } },
    },
    orderBy: { payTime: "asc" },
  });

  const now = Date.now();
  type MethodGroup = { count: number; amount: number; oldestPayTime: string | null };
  const byMethod: Record<string, MethodGroup> = {
    offline: { count: 0, amount: 0, oldestPayTime: null },
    wechat: { count: 0, amount: 0, oldestPayTime: null },
    alipay: { count: 0, amount: 0, oldestPayTime: null },
    unknown: { count: 0, amount: 0, oldestPayTime: null },
  };

  const details: InFlightDetailRow[] = [];
  let alertCount = 0;
  let totalAmount = 0;

  for (const o of orders) {
    const pm = o.payment?.payMethod ?? "unknown";
    const bucket = byMethod[pm] ?? byMethod.unknown;
    bucket.count++;
    bucket.amount += o.payPrice;
    totalAmount += o.payPrice;
    const anchor = o.payTime ?? o.createdAt;
    const ts = anchor.toISOString();
    if (!bucket.oldestPayTime || ts < bucket.oldestPayTime) bucket.oldestPayTime = ts;

    const agingDays = Math.floor((now - anchor.getTime()) / (24 * 3600 * 1000));
    if (agingDays > AGING_ALERT_DAYS) alertCount++;

    details.push({
      orderId: o.id,
      orderNo: o.no,
      studentName: o.student?.name ?? null,
      campusId: o.campusId,
      campusName: o.campus?.name ?? o.campusId,
      payPrice: o.payPrice,
      payMethod: o.payment?.payMethod ?? null,
      subChannel: o.payment?.subChannel ?? null,
      payTime: o.payTime,
      createdAt: o.createdAt,
      agingDays,
    });
  }

  return {
    summary: { total: { count: orders.length, amount: totalAmount }, byMethod, alertCount },
    details,
  };
}
