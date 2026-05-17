/**
 * 日期工具 — 处理 Prisma @db.Date 字段的时区问题
 *
 * 核心问题：Prisma 对 @db.Date 列始终使用 UTC 来序列化/反序列化日期。
 * - 写入：从 JS Date 提取 UTC 日期部分发给 PG
 * - 读取：将 PG date 值创建为 UTC 午夜的 JS Date
 *
 * 因此所有 @db.Date 交互必须使用 UTC 午夜的 Date，
 * 前端显示也必须使用 { timeZone: "UTC" } 来避免浏览器时区导致 ±1 天偏移。
 */

/**
 * 将 YYYY-MM-DD 字符串转为 UTC 午夜的 Date
 * 用于 Prisma @db.Date 字段的写入和查询
 */
export function parseDateUTC(dateStr: string): Date {
  return new Date(dateStr + "T00:00:00.000Z");
}

/**
 * 从 Date 对象提取 UTC 日期字符串 YYYY-MM-DD
 * 用于从 Prisma 读取的 @db.Date 值中提取可靠的日期字符串
 */
export function formatDateUTC(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return d.toISOString().split("T")[0];
}

/**
 * 北京时间（Asia/Shanghai）今日 00:00 对应的 UTC Date
 * 用于自然日去重 / 当日聚合等场景
 */
export function startOfTodayShanghai(): Date {
  const offset = 8 * 60 * 60 * 1000;
  const shanghai = new Date(Date.now() + offset);
  return new Date(
    Date.UTC(shanghai.getUTCFullYear(), shanghai.getUTCMonth(), shanghai.getUTCDate()) - offset,
  );
}
