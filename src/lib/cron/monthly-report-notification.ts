/**
 * 每月 1 号 09:00（北京时间）给所有 super_admin / campus_admin 推送
 * 「上月经营月报已就绪」站内消息。链接：/api/reports/exec/monthly-pdf。
 *
 * 幂等键 = 上月 "YYYY-MM"。
 */

import { nowInShanghai, shanghaiDayStartToUtc } from "./shanghai-time";
import { notifyAdmins } from "@/lib/notifications/notify-admins";

const TYPE = "monthly_report_ready";

interface MonthlyWindow {
  shouldTrigger: boolean;
  lastMonthYm: string;
  lastMonthStartIso: string;
  lastMonthEndIso: string;
}

function computeWindow(anchor: Date = new Date()): MonthlyWindow {
  const now = nowInShanghai(anchor);
  const lastMonthStart = shanghaiDayStartToUtc(now.year, now.monthIdx - 1, 1);
  const thisMonthStart = shanghaiDayStartToUtc(now.year, now.monthIdx, 1);
  const lastMonthEnd = new Date(thisMonthStart.getTime() - 1);
  // 上月 ISO 字符串 YYYY-MM —— 用 lastMonthStart 的 +8h 北京日历反推
  const lmYear = now.monthIdx === 0 ? now.year - 1 : now.year;
  const lmMonth = now.monthIdx === 0 ? 12 : now.monthIdx;
  return {
    shouldTrigger: now.day === 1 && now.hour >= 9,
    lastMonthYm: `${lmYear}-${String(lmMonth).padStart(2, "0")}`,
    lastMonthStartIso: lastMonthStart.toISOString(),
    lastMonthEndIso: lastMonthEnd.toISOString(),
  };
}

export async function notifyMonthlyReportReady(opts: { skipTimeCheck?: boolean } = {}): Promise<void> {
  const w = computeWindow();
  if (!opts.skipTimeCheck && !w.shouldTrigger) return;

  const link = `/api/reports/exec/monthly-pdf?from=${encodeURIComponent(w.lastMonthStartIso)}&to=${encodeURIComponent(w.lastMonthEndIso)}`;
  const result = await notifyAdmins({
    type: TYPE,
    title: `上月经营月报已就绪（${w.lastMonthYm}）`,
    body: {
      fromIso: w.lastMonthStartIso,
      toIso: w.lastMonthEndIso,
      monthYm: w.lastMonthYm,
      link,
      actionHint: "点击下载 PDF 月报",
    },
    relatedType: "monthly_report",
    relatedId: w.lastMonthYm,
  });

  if (result.sent > 0) {
    console.log(`[cron:monthly-report-notification] 推送 ${result.sent} 人，relatedId=${w.lastMonthYm}`);
  }
}

export const getNowInfoForTest = computeWindow;
