/**
 * 报表快照 cron（plan_reports.md §9 物化策略）。
 *
 * 复用 MetricsDaily 表（lessons #163 「半成品接通」发现 — 不新建表）。
 *
 * **metric 命名空间约定** `report.{domain}.{name}`：
 *   - report.finance.revenue.reconciled    财务：已对账营收（status∈{10,20}）
 *   - report.finance.revenue.in_flight     财务：在途资金（status=5）
 *   - report.finance.revenue.deferred      财务：预收余额（ClassHour.tuitionRemains）
 *   - report.finance.revenue.earned        财务：真实收入（已消耗课时 × unitPrice）
 *   - report.finance.revenue.goods         财务：教材收入
 *   - report.finance.refund.type_{0..6}    财务：按 refundType 拆分的退款金额
 *
 * **W2.6 当前阶段：只写入快照（cron 每日凌晨写昨日）；service 查询仍走实时**。
 * W3 教师/销售报表落地时再切换 service 用 snapshot（避免 W2 一次到位过深耦合）。
 */

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import * as Balance from "@/services/class-hour-balance.service";

export const REPORT_METRIC_PREFIX = "report.";

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setUTCHours(0, 0, 0, 0);
  return x;
}

function endOfDay(d: Date): Date {
  const x = new Date(d);
  x.setUTCHours(23, 59, 59, 999);
  return x;
}

/** 主入口：每日 01:00（容器内 TZ=Asia/Shanghai → 北京 09:00）+ 容器重启首跑 */
export async function rebuildReportSnapshots(): Promise<void> {
  const now = new Date();
  const yesterday = startOfDay(new Date(now.getTime() - 24 * 3600 * 1000));

  const guard = await prisma.metricsDaily.findFirst({
    where: { metric: { startsWith: REPORT_METRIC_PREFIX }, date: yesterday },
    select: { id: true },
  });
  if (guard) return;

  try {
    await rebuildFinanceSnapshots(yesterday);
  } catch (e) {
    console.error("[cron:report-snapshot] finance failed:", e);
  }

  // 哨兵防重（即使部分模块失败，也写哨兵避免下一轮重跑已成功的模块；失败模块由人工 truncate 重跑）
  await prisma.metricsDaily.create({
    data: {
      metric: `${REPORT_METRIC_PREFIX}_sentinel`,
      date: yesterday,
      campusId: null,
      value: 0,
      metadata: { sentinel: true, rebuiltAt: now.toISOString() },
    },
  });
}

/**
 * upsert 包装：Prisma compound unique 在 campusId=null 时 TS 类型不接受 null，
 * 用 findFirst + update/create 模拟。cron 单进程跑无并发竞态。
 */
async function writeMetric(metric: string, date: Date, campusId: string | null, value: number, metadata?: Prisma.InputJsonValue): Promise<void> {
  const existing = await prisma.metricsDaily.findFirst({
    where: { metric, date, campusId },
    select: { id: true },
  });
  if (existing) {
    await prisma.metricsDaily.update({
      where: { id: existing.id },
      data: { value, metadata: metadata ?? Prisma.JsonNull },
    });
  } else {
    await prisma.metricsDaily.create({
      data: { metric, date, campusId, value, metadata: metadata ?? Prisma.JsonNull },
    });
  }
}

/**
 * 财务模块快照（W2.1-W2.4 对齐）。
 * 按校区拆分单独写一条 + 一条 campusId=null 的"全公司汇总"。
 */
export async function rebuildFinanceSnapshots(date: Date): Promise<void> {
  const dayStart = startOfDay(date);
  const dayEnd = endOfDay(date);
  const campuses = await prisma.campus.findMany({ select: { id: true } });
  const campusIds: (string | null)[] = [null, ...campuses.map((c) => c.id)];

  for (const campusId of campusIds) {
    const where = campusId ? { campusId } : {};
    const payTimeWhere = { payTime: { gte: dayStart, lte: dayEnd } };

    const [reconciled, inFlight, earned, goods] = await Promise.all([
      prisma.order.aggregate({
        where: { ...where, ...payTimeWhere, deletedAt: null, status: { in: [10, 20] } },
        _sum: { payPrice: true },
      }),
      prisma.order.aggregate({
        where: { ...where, ...payTimeWhere, deletedAt: null, status: 5 },
        _sum: { payPrice: true },
      }),
      Balance.getEarnedRevenue(prisma, { campusId: campusId ?? undefined, dateFrom: dayStart, dateTo: dayEnd }),
      Balance.getGoodsRevenue(prisma, { campusId: campusId ?? undefined, dateFrom: dayStart, dateTo: dayEnd }),
    ]);
    const deferred = await Balance.getDeferredRevenue(prisma, { campusId: campusId ?? undefined });

    await writeMetric("report.finance.revenue.reconciled", dayStart, campusId, reconciled._sum.payPrice ?? 0);
    await writeMetric("report.finance.revenue.in_flight", dayStart, campusId, inFlight._sum.payPrice ?? 0);
    await writeMetric("report.finance.revenue.deferred", dayStart, campusId, deferred);
    await writeMetric("report.finance.revenue.earned", dayStart, campusId, earned);
    await writeMetric("report.finance.revenue.goods", dayStart, campusId, goods);

    // 退款按 refundType 拆分
    const refundRows = await prisma.refund.groupBy({
      by: ["refundType"],
      where: {
        ...(campusId ? { campusId } : {}),
        createdAt: { gte: dayStart, lte: dayEnd },
      },
      _sum: { refundPrice: true },
      _count: true,
    });
    for (const r of refundRows) {
      await writeMetric(
        `report.finance.refund.type_${r.refundType}`,
        dayStart,
        campusId,
        r._sum.refundPrice ?? 0,
        { count: r._count },
      );
    }
  }
}
