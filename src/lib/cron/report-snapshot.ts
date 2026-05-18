/**
 * 报表快照 cron（plan_reports.md §9 物化策略）
 *
 * 设计原则：
 * - 复用现有 MetricsDaily 表，**不新建表**（已有 metric/date/campusId/value/metadata 五字段够用）
 * - **metric 命名空间约定**：报表指标统一前缀 `report.{domain}.{name}`，例如：
 *   - report.finance.revenue.confirmed        财务：已对账营收
 *   - report.finance.refund.amount.type_3     财务：整单退款金额
 *   - report.sales.lead.count                 销售：线索数
 *   - report.sales.order.businessType_new     销售：招新订单数
 *   - report.teaching.attendance.rate         教务：出勤率
 *   - report.exec.campus.score                高管：校区综合分
 *
 * 单 metric 触达多 campusId 时按校区拆行。
 * **W1 阶段：仅注册框架占位，聚合逻辑在 W2-W4 各报表落地时按需填写。**
 */

import { prisma } from "@/lib/prisma";

/** 报表 metric 命名空间根 */
export const REPORT_METRIC_PREFIX = "report.";

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setUTCHours(0, 0, 0, 0);
  return x;
}

/**
 * 主入口：每日 01:00（北京时间）+ 容器重启首跑。
 * 当前为空占位——W2 起按 metric 分模块追加聚合，每模块独立 try-catch 互不影响。
 */
export async function rebuildReportSnapshots(): Promise<void> {
  const now = new Date();
  const yesterday = startOfDay(new Date(now.getTime() - 24 * 3600 * 1000));

  // 防重：如果昨日 report.* 已写过则跳过整轮（粗粒度，单 metric 失败后人工 truncate 重跑）
  const guard = await prisma.metricsDaily.findFirst({
    where: { metric: { startsWith: REPORT_METRIC_PREFIX }, date: yesterday },
    select: { id: true },
  });
  if (guard) return;

  // === W2-W4 在此处追加聚合任务 ===
  // 例：
  //   await rebuildFinanceSnapshots(yesterday);
  //   await rebuildSalesSnapshots(yesterday);
  //   await rebuildTeachingSnapshots(yesterday);
  //   await rebuildExecSnapshots(yesterday);

  // W1 占位：写一条 sentinel 标记本日已尝试，避免循环触发
  await prisma.metricsDaily.create({
    data: {
      metric: `${REPORT_METRIC_PREFIX}_sentinel`,
      date: yesterday,
      campusId: null,
      value: 0,
      metadata: { sentinel: true, note: "W1 占位，等待 W2 聚合任务填充" },
    },
  });
}
