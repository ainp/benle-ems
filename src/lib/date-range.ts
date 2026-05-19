/**
 * 报表时间维度统一工具。
 *
 * 一切报表 API 入参的"时间范围"都必须经过本文件序列化/反序列化，避免
 * 各 service 自己手写 dateFrom/dateTo 解析（容易踩 TZ + 闰年 + 跨年学期边界）。
 *
 * 与 plan_reports.md §6 时间维度规范对齐。
 */

import {
  addMonths,
  addWeeks,
  addYears,
  endOfDay,
  endOfMonth,
  endOfWeek,
  endOfYear,
  startOfDay,
  startOfMonth,
  startOfWeek,
  startOfYear,
  subDays,
} from "date-fns";
import { monthToSeason, type SeasonCode } from "./season";

export type DateRange = { from: Date; to: Date };

export type RangeCompareMode = "yoy" | "mom" | "wow" | "none";

export type RangePreset =
  | "today"
  | "yesterday"
  | "thisWeek"
  | "lastWeek"
  | "thisMonth"
  | "lastMonth"
  | "thisSemester"
  | "thisYear"
  | "lastYear"
  | "custom";

export const PRESET_LABELS: Record<RangePreset, string> = {
  today: "今日",
  yesterday: "昨日",
  thisWeek: "本周",
  lastWeek: "上周",
  thisMonth: "本月",
  lastMonth: "上月",
  thisSemester: "本学期",
  thisYear: "本年",
  lastYear: "去年",
  custom: "自定义",
};

const WEEK_OPTS = { weekStartsOn: 1 as const }; // 国内习惯：周一作为一周起点

/** 各学期对应的月份区间（寒假特殊：12-2 月跨年） */
const SEASON_MONTHS: Record<SeasonCode, [number, number]> = {
  spring: [3, 6],
  summer: [7, 8],
  autumn: [9, 11],
  winter: [12, 2],
};

/** Preset → DateRange；custom 返回 null（由 UI 自行处理日历选择） */
export function presetToRange(preset: RangePreset, anchor: Date = new Date()): DateRange | null {
  if (preset === "custom") return null;
  switch (preset) {
    case "today":
      return { from: startOfDay(anchor), to: endOfDay(anchor) };
    case "yesterday": {
      const y = subDays(anchor, 1);
      return { from: startOfDay(y), to: endOfDay(y) };
    }
    case "thisWeek":
      return { from: startOfWeek(anchor, WEEK_OPTS), to: endOfWeek(anchor, WEEK_OPTS) };
    case "lastWeek": {
      const lw = subDays(anchor, 7);
      return { from: startOfWeek(lw, WEEK_OPTS), to: endOfWeek(lw, WEEK_OPTS) };
    }
    case "thisMonth":
      return { from: startOfMonth(anchor), to: endOfMonth(anchor) };
    case "lastMonth": {
      const lm = addMonths(anchor, -1);
      return { from: startOfMonth(lm), to: endOfMonth(lm) };
    }
    case "thisYear":
      return { from: startOfYear(anchor), to: endOfYear(anchor) };
    case "lastYear": {
      const ly = addYears(anchor, -1);
      return { from: startOfYear(ly), to: endOfYear(ly) };
    }
    case "thisSemester":
      return semesterRangeOf(anchor);
  }
}

/** 当前学期范围：处理寒假跨年（12/1/2 月） */
function semesterRangeOf(anchor: Date): DateRange {
  const month = anchor.getMonth() + 1;
  const year = anchor.getFullYear();
  const season = monthToSeason(month);
  if (season === "winter") {
    if (month === 12) {
      return {
        from: startOfDay(new Date(year, 11, 1)),
        to: endOfMonth(new Date(year + 1, 1, 1)),
      };
    }
    return {
      from: startOfDay(new Date(year - 1, 11, 1)),
      to: endOfMonth(new Date(year, 1, 1)),
    };
  }
  const [startM, endM] = SEASON_MONTHS[season];
  return {
    from: startOfDay(new Date(year, startM - 1, 1)),
    to: endOfMonth(new Date(year, endM - 1, 1)),
  };
}

/** DateRange → URL query 兼容的 ISO 字符串对 */
export function serializeRange(r: DateRange): { from: string; to: string } {
  return { from: r.from.toISOString(), to: r.to.toISOString() };
}

/** URL query → DateRange；不合法返 null（含 from > to / Invalid Date） */
export function parseRange(q: { from?: string | null; to?: string | null }): DateRange | null {
  if (!q.from || !q.to) return null;
  const from = new Date(q.from);
  const to = new Date(q.to);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return null;
  if (from > to) return null;
  return { from, to };
}

/** 同比（去年同期） */
export function yoyOf(r: DateRange): DateRange {
  return { from: addYears(r.from, -1), to: addYears(r.to, -1) };
}

/** 环比（上月同期） */
export function momOf(r: DateRange): DateRange {
  return { from: addMonths(r.from, -1), to: addMonths(r.to, -1) };
}

/** 周环比（上周同期） */
export function wowOf(r: DateRange): DateRange {
  return { from: addWeeks(r.from, -1), to: addWeeks(r.to, -1) };
}

/** 统一对比偏移入口 */
export function compareOf(mode: RangeCompareMode, r: DateRange): DateRange | null {
  switch (mode) {
    case "yoy":
      return yoyOf(r);
    case "mom":
      return momOf(r);
    case "wow":
      return wowOf(r);
    case "none":
      return null;
  }
}

const VALID_COMPARE: ReadonlyArray<RangeCompareMode> = ["none", "yoy", "mom", "wow"];

/** URL query 字符串 → RangeCompareMode（非法值兜底 "none"） */
export function parseCompareMode(raw: string | null | undefined): RangeCompareMode {
  if (!raw) return "none";
  return (VALID_COMPARE as readonly string[]).includes(raw) ? (raw as RangeCompareMode) : "none";
}

/** 报表页面 DateRangePicker 默认 state 工厂；收敛 10 处 page 的 lazy init 模板 */
export interface PickerState {
  preset: RangePreset;
  range: DateRange | null;
  compare: RangeCompareMode;
}

export function defaultPickerValue(preset: RangePreset = "thisMonth"): PickerState {
  return { preset, range: presetToRange(preset), compare: "none" };
}

/** 对比模式中文标签（前端展示用） */
export const COMPARE_MODE_LABEL: Record<RangeCompareMode, string> = {
  none: "",
  yoy: "去年同期",
  mom: "上月同期",
  wow: "上周同期",
};
