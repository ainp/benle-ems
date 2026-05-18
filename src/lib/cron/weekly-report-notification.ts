/**
 * 每周一 09:00（北京时间）给所有 super_admin / campus_admin 推送
 * 「本周经营周报已就绪」站内消息。点击可跳转 /reports/exec/weekly-pdf 下载。
 *
 * lessons #164 教训：微信模板消息禁推送报表 → 改用站内消息 + 红点（合规）。
 * 复用 lessons #162 Notification 表，幂等键 = 上周一 ISO 日期（每周仅推一次）。
 */

import { prisma } from "@/lib/prisma";

const TYPE = "weekly_report_ready";

/** 当前北京时间「周几」+「小时」+「上周一日期字符串」 */
function getNowInfoShanghai(): { dayOfWeek: number; hour: number; lastMondayDateStr: string; lastMondayIso: string; lastSundayEndIso: string } {
  const offset = 8 * 60 * 60 * 1000;
  const now = new Date();
  const shanghai = new Date(now.getTime() + offset);
  // 用 UTC 取值（已偏移到北京）
  const dayOfWeek = shanghai.getUTCDay() === 0 ? 7 : shanghai.getUTCDay(); // 周一=1 周日=7
  const hour = shanghai.getUTCHours();

  // 上周一：现在 - (dayOfWeek - 1 + 7) 天
  const daysBackToLastMonday = dayOfWeek - 1 + 7;
  const lastMondayShanghai = new Date(shanghai.getTime() - daysBackToLastMonday * 86400000);
  const ly = lastMondayShanghai.getUTCFullYear();
  const lm = String(lastMondayShanghai.getUTCMonth() + 1).padStart(2, "0");
  const ld = String(lastMondayShanghai.getUTCDate()).padStart(2, "0");
  const lastMondayDateStr = `${ly}-${lm}-${ld}`;

  // 上周一 00:00 北京 → UTC 上周日 16:00
  const lastMondayUtc = new Date(Date.UTC(ly, lastMondayShanghai.getUTCMonth(), lastMondayShanghai.getUTCDate()) - offset);
  // 上周日 23:59:59 北京 → 上周一 +7 天 -1ms
  const lastSundayEndUtc = new Date(lastMondayUtc.getTime() + 7 * 86400000 - 1);

  return {
    dayOfWeek,
    hour,
    lastMondayDateStr,
    lastMondayIso: lastMondayUtc.toISOString(),
    lastSundayEndIso: lastSundayEndUtc.toISOString(),
  };
}

export async function notifyWeeklyReportReady(opts: { skipTimeCheck?: boolean } = {}): Promise<void> {
  const info = getNowInfoShanghai();

  // 触发条件：北京时间周一 09:00 之后（每小时自检，命中窗口才执行）
  if (!opts.skipTimeCheck && !(info.dayOfWeek === 1 && info.hour >= 9)) return;

  // 幂等：本周一已写过同 relatedId 通知则跳过
  const existing = await prisma.notification.findFirst({
    where: { type: TYPE, relatedId: info.lastMondayDateStr },
    select: { id: true },
  });
  if (existing) return;

  // 接收人：所有 super_admin / campus_admin（active）
  const recipients = await prisma.user.findMany({
    where: {
      status: 1,
      userRoles: { some: { role: { code: { in: ["super_admin", "campus_admin"] } } } },
    },
    select: { id: true },
  });

  if (recipients.length === 0) return;

  const link = `/reports/exec/weekly-pdf?from=${encodeURIComponent(info.lastMondayIso)}&to=${encodeURIComponent(info.lastSundayEndIso)}`;
  const title = `本周经营周报已就绪（${info.lastMondayDateStr} 起）`;

  await prisma.notification.createMany({
    data: recipients.map((r) => ({
      userId: r.id,
      type: TYPE,
      title,
      body: {
        fromIso: info.lastMondayIso,
        toIso: info.lastSundayEndIso,
        weekStartDate: info.lastMondayDateStr,
        link,
        hint: "点击下载 PDF 周报",
      },
      relatedType: "weekly_report",
      relatedId: info.lastMondayDateStr,
    })),
  });

  console.log(`[cron:weekly-report-notification] 推送 ${recipients.length} 人，relatedId=${info.lastMondayDateStr}`);
}

/** 测试 helper：返回当前触发逻辑判定（供 verify 脚本调用） */
export function getNowInfoForTest() {
  return getNowInfoShanghai();
}
