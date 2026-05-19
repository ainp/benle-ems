/**
 * 北京时间换算 helper（cron 触发窗口判定 + UTC 边界生成）。
 *
 * Why: 三个报表 cron（周/月/年）+ 未来扩展（季报/半年报）都需要按北京日历日触发，
 * 各自手算 `getTime()+8h` + UTC getters 容易踩 TZ 边界、闰年、跨年 bug。集中到一处。
 */

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

export interface ShanghaiNow {
  year: number;
  month: number; // 1-12
  monthIdx: number; // 0-11
  day: number;
  hour: number;
  dayOfWeek: number; // 周一=1 周日=7
}

/** anchor 默认为 new Date()。返回当下「北京日历」上的 year/month/day/hour/dayOfWeek。 */
export function nowInShanghai(anchor: Date = new Date()): ShanghaiNow {
  const sh = new Date(anchor.getTime() + SHANGHAI_OFFSET_MS);
  return {
    year: sh.getUTCFullYear(),
    month: sh.getUTCMonth() + 1,
    monthIdx: sh.getUTCMonth(),
    day: sh.getUTCDate(),
    hour: sh.getUTCHours(),
    dayOfWeek: sh.getUTCDay() === 0 ? 7 : sh.getUTCDay(),
  };
}

/** 北京日历某日 00:00 → UTC Date（用于 prisma 时间边界查询）。 */
export function shanghaiDayStartToUtc(year: number, monthIdx: number, day: number): Date {
  return new Date(Date.UTC(year, monthIdx, day) - SHANGHAI_OFFSET_MS);
}
