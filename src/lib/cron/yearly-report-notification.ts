/**
 * 每年 1 月 1 日 10:00（北京时间）给所有 super_admin / campus_admin 推送
 * 「去年经营年报已就绪」站内消息。链接：/api/reports/exec/yearly-pdf。
 *
 * 错峰到 10:00 避开 monthly-report 09:00（同日跨年）。
 * 幂等键 = 去年 "YYYY"。
 */

import { nowInShanghai, shanghaiDayStartToUtc } from "./shanghai-time";
import { notifyAdmins } from "@/lib/notifications/notify-admins";

const TYPE = "yearly_report_ready";

interface YearlyWindow {
  shouldTrigger: boolean;
  lastYear: string;
  lastYearStartIso: string;
  lastYearEndIso: string;
}

function computeWindow(anchor: Date = new Date()): YearlyWindow {
  const now = nowInShanghai(anchor);
  const ly = now.year - 1;
  const lastYearStart = shanghaiDayStartToUtc(ly, 0, 1);
  const thisYearStart = shanghaiDayStartToUtc(now.year, 0, 1);
  const lastYearEnd = new Date(thisYearStart.getTime() - 1);
  return {
    shouldTrigger: now.month === 1 && now.day === 1 && now.hour >= 10,
    lastYear: String(ly),
    lastYearStartIso: lastYearStart.toISOString(),
    lastYearEndIso: lastYearEnd.toISOString(),
  };
}

export async function notifyYearlyReportReady(opts: { skipTimeCheck?: boolean } = {}): Promise<void> {
  const w = computeWindow();
  if (!opts.skipTimeCheck && !w.shouldTrigger) return;

  const link = `/api/reports/exec/yearly-pdf?from=${encodeURIComponent(w.lastYearStartIso)}&to=${encodeURIComponent(w.lastYearEndIso)}`;
  const result = await notifyAdmins({
    type: TYPE,
    title: `${w.lastYear} 年度经营年报已就绪`,
    body: {
      fromIso: w.lastYearStartIso,
      toIso: w.lastYearEndIso,
      year: w.lastYear,
      link,
      actionHint: "点击下载 PDF 年报",
    },
    relatedType: "yearly_report",
    relatedId: w.lastYear,
  });

  if (result.sent > 0) {
    console.log(`[cron:yearly-report-notification] 推送 ${result.sent} 人，relatedId=${w.lastYear}`);
  }
}

export const getNowInfoForTest = computeWindow;
