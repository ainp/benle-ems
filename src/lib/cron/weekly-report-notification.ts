/**
 * 每周一 09:00（北京时间）给所有 super_admin / campus_admin 推送
 * 「本周经营周报已就绪」站内消息。点击可跳转 /api/reports/exec/weekly-pdf 下载。
 *
 * lessons #164：微信模板消息禁推送报表 → 改用站内消息 + 红点（合规）。
 * 幂等键 = 上周一 ISO 日期（每周仅推一次）。
 */

import { nowInShanghai, shanghaiDayStartToUtc } from "./shanghai-time";
import { notifyAdmins } from "@/lib/notifications/notify-admins";

const TYPE = "weekly_report_ready";

interface WeeklyWindow {
  shouldTrigger: boolean;
  lastMondayDateStr: string;
  lastMondayIso: string;
  lastSundayEndIso: string;
}

function computeWindow(anchor: Date = new Date()): WeeklyWindow {
  const now = nowInShanghai(anchor);
  // 上周一：当前日历日 - (dayOfWeek - 1) - 7 天
  const daysBackToLastMonday = now.dayOfWeek - 1 + 7;
  const lastMondayUtc = new Date(
    shanghaiDayStartToUtc(now.year, now.monthIdx, now.day).getTime() - daysBackToLastMonday * 86400000,
  );
  // 一周末尾 = 上周一 + 7 天 - 1ms
  const lastSundayEndUtc = new Date(lastMondayUtc.getTime() + 7 * 86400000 - 1);
  return {
    shouldTrigger: now.dayOfWeek === 1 && now.hour >= 9,
    lastMondayDateStr: lastMondayUtc.toISOString().slice(0, 10),
    lastMondayIso: lastMondayUtc.toISOString(),
    lastSundayEndIso: lastSundayEndUtc.toISOString(),
  };
}

export async function notifyWeeklyReportReady(opts: { skipTimeCheck?: boolean } = {}): Promise<void> {
  const w = computeWindow();
  if (!opts.skipTimeCheck && !w.shouldTrigger) return;

  const link = `/api/reports/exec/weekly-pdf?from=${encodeURIComponent(w.lastMondayIso)}&to=${encodeURIComponent(w.lastSundayEndIso)}`;
  const result = await notifyAdmins({
    type: TYPE,
    title: `本周经营周报已就绪（${w.lastMondayDateStr} 起）`,
    body: {
      fromIso: w.lastMondayIso,
      toIso: w.lastSundayEndIso,
      weekStartDate: w.lastMondayDateStr,
      link,
      actionHint: "点击下载 PDF 周报",
    },
    relatedType: "weekly_report",
    relatedId: w.lastMondayDateStr,
  });

  if (result.sent > 0) {
    console.log(`[cron:weekly-report-notification] 推送 ${result.sent} 人，relatedId=${w.lastMondayDateStr}`);
  }
}

export const getNowInfoForTest = computeWindow;
