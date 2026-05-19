/**
 * BullMQ job：周/月/年报站内消息通知（三合一）
 *
 * 抽取出共享 helper 消除原 weekly/monthly/yearly 三件套 90% 重复（计划 P2）。
 *
 * BullMQ cron 表达式已保证精准窗口触发，因此调用底层业务函数时
 * 强制 skipTimeCheck=true，跳过原"1h 自检 + 内部窗口判定"逻辑。
 * 幂等键（relatedId）由业务函数内部保证，多实例触发安全。
 */

import { notifyWeeklyReportReady } from "@/lib/cron/weekly-report-notification";
import { notifyMonthlyReportReady } from "@/lib/cron/monthly-report-notification";
import { notifyYearlyReportReady } from "@/lib/cron/yearly-report-notification";

export async function runWeekly(): Promise<void> {
  await notifyWeeklyReportReady({ skipTimeCheck: true });
}

export async function runMonthly(): Promise<void> {
  await notifyMonthlyReportReady({ skipTimeCheck: true });
}

export async function runYearly(): Promise<void> {
  await notifyYearlyReportReady({ skipTimeCheck: true });
}
