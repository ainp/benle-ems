/**
 * 每日指标统计（Phase 2 阶段 4）
 *
 * - 每小时检查一次：如果今天的指标还没写过，就计算昨天的并写入
 * - 防重：metrics_daily 有 unique(metric, date, campusId) 约束
 * - 异常检测：今日 > 30 天均值 + 3σ → 写一条特殊 metric "alert.cancel_anomaly"
 */

import { prisma } from "@/lib/prisma";

const METRIC_CANCEL = "order.cancelled.count";
const METRIC_ALERT = "alert.cancel_anomaly";

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setUTCHours(0, 0, 0, 0);
  return x;
}

export async function computeDailyMetrics(): Promise<void> {
  const now = new Date();
  const yesterday = startOfDay(new Date(now.getTime() - 24 * 3600 * 1000));
  const today = startOfDay(now);

  // 检查今天是否已计算过昨天的指标
  const already = await prisma.metricsDaily.findFirst({
    where: { metric: METRIC_CANCEL, date: yesterday },
    select: { id: true },
  });
  if (already) return;

  // 计算昨天各校区取消量
  const counts = await prisma.order.groupBy({
    by: ["campusId"],
    where: {
      cancelledAt: { gte: yesterday, lt: today },
      deletedAt: null,
    },
    _count: true,
  });

  if (counts.length === 0) {
    // 昨天没有任何取消 → 写一条 sentinel（avoid 重复计算）
    await prisma.metricsDaily.create({
      data: {
        metric: METRIC_CANCEL,
        date: yesterday,
        campusId: null,
        value: 0,
        metadata: { sentinel: true },
      },
    });
    return;
  }

  // 写入各校区指标
  for (const c of counts) {
    await prisma.metricsDaily.upsert({
      where: { metric_date_campusId: { metric: METRIC_CANCEL, date: yesterday, campusId: c.campusId } },
      create: { metric: METRIC_CANCEL, date: yesterday, campusId: c.campusId, value: c._count },
      update: { value: c._count },
    });
  }

  // 异常检测：取过去 30 天数据，若昨日 > mean + 3σ 触发告警
  const thirtyDaysAgo = new Date(yesterday.getTime() - 30 * 24 * 3600 * 1000);
  for (const c of counts) {
    const recent = await prisma.metricsDaily.findMany({
      where: {
        metric: METRIC_CANCEL,
        campusId: c.campusId,
        date: { gte: thirtyDaysAgo, lt: yesterday },
      },
      select: { value: true },
    });
    if (recent.length < 7) continue; // 数据点不足 7 天不告警
    const values = recent.map((r) => r.value);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length;
    const std = Math.sqrt(variance);
    const threshold = mean + 3 * std;
    if (c._count > threshold && c._count > 5) {
      await prisma.metricsDaily.create({
        data: {
          metric: METRIC_ALERT,
          date: yesterday,
          campusId: c.campusId,
          value: c._count,
          metadata: { mean, std, threshold, message: `取消量异常：昨日 ${c._count}，30天均值 ${mean.toFixed(1)} ± ${std.toFixed(1)}` },
        },
      });
      console.warn(`[cron:daily-metrics] 取消量异常 校区${c.campusId} 昨日=${c._count} 均值=${mean.toFixed(1)} σ=${std.toFixed(1)}`);
    }
  }
}
