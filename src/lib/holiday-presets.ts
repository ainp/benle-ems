/**
 * 假期预设类型 + 级别映射常量。
 *
 * ⚠️ 数据已迁移到 DB 表 holiday_preset_sources。
 * - 取年份明细：调用 holiday.service 的 getPresetsByYear（async）
 * - 列出已加载年份：调用 getAvailablePresetYears（async）
 * - 拉取新年份数据：UI 通过 /api/holiday-preset-sources/fetch
 */

export interface HolidayPreset {
  name: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;
  level: 1 | 2;
  remark?: string;
}

/** 假期级别常量（仅保留 1=强制停课 / 2=建议停课） */
export const HOLIDAY_LEVEL_MAP: Record<number, { label: string; variant: "destructive" | "secondary" | "outline" }> = {
  1: { label: "强制停课", variant: "destructive" },
  2: { label: "建议停课", variant: "secondary" },
};
