// 季节/学年推导工具（四季制，按 学年 归属）

export type SeasonCode = "spring" | "summer" | "autumn" | "winter";

export const SEASON_LABELS: Record<SeasonCode, string> = {
  spring: "春",
  summer: "暑",
  autumn: "秋",
  winter: "寒",
};

export const SEASON_ORDER: SeasonCode[] = ["spring", "summer", "autumn", "winter"];

/** 时间线排序索引：春=1 暑=2 秋=3 寒=4（用于跨年期次的自然时序排序） */
const SEASON_TIMELINE_INDEX: Record<SeasonCode, number> = {
  spring: 1, summer: 2, autumn: 3, winter: 4,
};

/**
 * 按"实际时间线"排序期：[seasonYear ASC, 春暑秋寒 ASC]
 * 用于转期后期次显示重排，rolling 期（season=null）排到最后
 */
export function sortPeriodsByTimeline<T extends { season?: string | null; seasonYear?: number | null }>(
  periods: T[],
): T[] {
  return [...periods].sort((a, b) => {
    const ya = a.seasonYear ?? Number.MAX_SAFE_INTEGER;
    const yb = b.seasonYear ?? Number.MAX_SAFE_INTEGER;
    if (ya !== yb) return ya - yb;
    const sa = SEASON_TIMELINE_INDEX[a.season as SeasonCode] ?? 99;
    const sb = SEASON_TIMELINE_INDEX[b.season as SeasonCode] ?? 99;
    return sa - sb;
  });
}

/**
 * 2:1 拆分用的季节权重：春/秋 各 2 份，暑/寒 各 1 份
 * 用于按 DiscountPolicy (applyTo=tuition, type=1) 分摊减免到各期
 */
export const SEASON_TUITION_WEIGHT: Record<SeasonCode, number> = {
  spring: 2,
  autumn: 2,
  summer: 1,
  winter: 1,
};

/**
 * 根据月份推导季节：
 * - 3-6 月 → 春
 * - 7-8 月 → 暑
 * - 9-11 月 → 秋
 * - 12、1、2 月 → 寒
 */
export function monthToSeason(month: number): SeasonCode {
  if (month >= 3 && month <= 6) return "spring";
  if (month >= 7 && month <= 8) return "summer";
  if (month >= 9 && month <= 11) return "autumn";
  return "winter"; // 12, 1, 2
}

/**
 * 按学年归属：寒假（12、1、2 月）属于上一学年
 * 例：2027-01 的寒假 → 2026 学年
 */
export function deriveSeasonFromDate(date: Date = new Date()): { season: SeasonCode; seasonYear: number } {
  const m = date.getMonth() + 1;
  const season = monthToSeason(m);
  let year = date.getFullYear();
  if (season === "winter" && (m === 1 || m === 2)) year -= 1;
  return { season, seasonYear: year };
}

/**
 * 从 allowedSeasons 集合中挑出"最接近当前"的一个：
 * 1. 若 current 在 allowed 中 → 直接用
 * 2. 否则从 SEASON_ORDER 里 current 之后循环找第一个在 allowed 的
 * 学年相应调整：绕过 winter 回到下一年的 spring 时 seasonYear+1
 */
export function pickDefaultSeason(
  allowed: SeasonCode[],
  current: { season: SeasonCode; seasonYear: number } = deriveSeasonFromDate(),
): { season: SeasonCode; seasonYear: number } {
  if (allowed.length === 0) return current;
  if (allowed.includes(current.season)) return current;

  const startIdx = SEASON_ORDER.indexOf(current.season);
  let seasonYear = current.seasonYear;
  for (let i = 1; i <= SEASON_ORDER.length; i++) {
    const idx = (startIdx + i) % SEASON_ORDER.length;
    const s = SEASON_ORDER[idx];
    // 从 winter 绕回 spring 时学年 +1
    if (idx === 0 && i !== 0) seasonYear += 1;
    if (allowed.includes(s)) return { season: s, seasonYear };
  }
  return current; // 兜底
}

/** 逗号分隔的 allowedSeasons 字符串 → 数组 */
export function parseAllowedSeasons(csv: string | null | undefined): SeasonCode[] {
  if (!csv) return [];
  return csv.split(",").map((s) => s.trim()).filter((s): s is SeasonCode =>
    SEASON_ORDER.includes(s as SeasonCode));
}
