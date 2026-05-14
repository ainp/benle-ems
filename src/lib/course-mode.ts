// 课程交付模式判定 helper
// rolling = 新课程体系（不分季节，滚动开课，如 40h×4 = 160h 一周两课时）
// seasonal = 旧课程体系（分春/暑/秋/寒，按学年归属）

import { SEASON_LABELS, SEASON_ORDER, type SeasonCode } from "@/lib/season";

export { SEASON_LABELS };
export type Season = SeasonCode;
export const SEASONS = SEASON_ORDER;

// CourseSku.seasonality 的字面量（Prisma schema 用 String，无原生 enum）
export const SEASONALITY = { SEASONAL: "seasonal", ROLLING: "rolling" } as const;
export type DeliveryMode = (typeof SEASONALITY)[keyof typeof SEASONALITY];

interface SkuLike {
  seasonality?: string | null;
}

interface CourseLike {
  skus?: SkuLike[] | null;
}

/** 判定课程交付模式。无 SKU 视为 seasonal（保守路径，避免漏配 season）。*/
export function getCourseDeliveryMode(course: CourseLike): DeliveryMode {
  const skus = course?.skus ?? [];
  if (skus.length === 0) return SEASONALITY.SEASONAL;
  return skus.some((s) => s.seasonality === SEASONALITY.SEASONAL)
    ? SEASONALITY.SEASONAL
    : SEASONALITY.ROLLING;
}

export function isCourseSeasonal(course: CourseLike): boolean {
  return getCourseDeliveryMode(course) === SEASONALITY.SEASONAL;
}

/** 渲染季节徽标文案：`2026春` / `未标季`（null 兜底）*/
export function formatSeasonBadge(season: string | null | undefined, seasonYear: number | null | undefined): string {
  if (!season || seasonYear == null) return "未标季";
  const label = SEASON_LABELS[season as Season];
  return `${seasonYear}${label ?? season}`;
}

/** 字符串 → Season 守卫（不在 SEASON_ORDER 内返回 null，避免不安全的 as 断言）*/
export function toSeason(s: string | null | undefined): Season | null {
  if (!s) return null;
  return (SEASON_ORDER as readonly string[]).includes(s) ? (s as Season) : null;
}

/** 给定基准学年，返回「上一/当前/下一」3 个学年（用于新增班级下拉笛卡尔积展开）*/
export function getSeasonYearCandidates(baseYear: number = new Date().getFullYear()): number[] {
  return [baseYear - 1, baseYear, baseYear + 1];
}
