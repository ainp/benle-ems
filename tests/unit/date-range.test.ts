import { describe, it, expect } from "vitest";
import { format } from "date-fns";
import {
  presetToRange,
  serializeRange,
  parseRange,
  yoyOf,
  momOf,
  wowOf,
  compareOf,
  type DateRange,
} from "@/lib/date-range";

/**
 * 关键：所有 anchor / base 都用本地 Date 构造（new Date(y, m-1, d)），
 * 不要用 UTC ISO 字符串——后者在不同时区会偏天偏月。
 * 断言全部走 date-fns format 取本地日历值，做到 TZ 无关。
 */
const ymd = (d: Date) => format(d, "yyyy-MM-dd");
const mo = (d: Date) => Number(format(d, "M"));
const yr = (d: Date) => Number(format(d, "yyyy"));

describe("date-range presets", () => {
  it("today: 锚点当天 00:00 到 23:59:59.999", () => {
    const r = presetToRange("today", new Date(2026, 4, 17, 15, 30))!;
    expect(ymd(r.from)).toBe("2026-05-17");
    expect(ymd(r.to)).toBe("2026-05-17");
  });

  it("yesterday: 锚点前一天整天", () => {
    const r = presetToRange("yesterday", new Date(2026, 4, 17, 10))!;
    expect(ymd(r.from)).toBe("2026-05-16");
    expect(ymd(r.to)).toBe("2026-05-16");
  });

  it("thisWeek: 周一为起（国内习惯）", () => {
    // 2026-05-17 是周日；周一应回到 2026-05-11
    const r = presetToRange("thisWeek", new Date(2026, 4, 17, 10))!;
    expect(ymd(r.from)).toBe("2026-05-11");
    expect(ymd(r.to)).toBe("2026-05-17");
  });

  it("lastWeek: 上一个周一到周日", () => {
    const r = presetToRange("lastWeek", new Date(2026, 4, 17, 10))!;
    expect(ymd(r.from)).toBe("2026-05-04");
    expect(ymd(r.to)).toBe("2026-05-10");
  });

  it("thisMonth & lastMonth: 月初到月末", () => {
    const tm = presetToRange("thisMonth", new Date(2026, 4, 17, 10))!;
    expect(ymd(tm.from)).toBe("2026-05-01");
    expect(ymd(tm.to)).toBe("2026-05-31");
    const lm = presetToRange("lastMonth", new Date(2026, 4, 17, 10))!;
    expect(ymd(lm.from)).toBe("2026-04-01");
    expect(ymd(lm.to)).toBe("2026-04-30");
  });

  it("thisYear: 锚点所在年的 1 月 1 日到 12 月 31 日", () => {
    const r = presetToRange("thisYear", new Date(2026, 4, 17, 10))!;
    expect(ymd(r.from)).toBe("2026-01-01");
    expect(ymd(r.to)).toBe("2026-12-31");
  });

  it("thisSemester 春: 3 月到 6 月底", () => {
    const r = presetToRange("thisSemester", new Date(2026, 3, 10))!;
    expect(ymd(r.from)).toBe("2026-03-01");
    expect(ymd(r.to)).toBe("2026-06-30");
  });

  it("thisSemester 寒（12 月）：12 月起到次年 2 月末", () => {
    const r = presetToRange("thisSemester", new Date(2026, 11, 20))!;
    expect(ymd(r.from)).toBe("2026-12-01");
    expect(ymd(r.to)).toBe("2027-02-28");
  });

  it("thisSemester 寒（1 月）：上年 12 月起到本年 2 月末", () => {
    const r = presetToRange("thisSemester", new Date(2027, 0, 20))!;
    expect(ymd(r.from)).toBe("2026-12-01");
    expect(ymd(r.to)).toBe("2027-02-28");
  });

  it("thisSemester 寒（闰年 2 月）：2 月 29 而不是 28", () => {
    const r = presetToRange("thisSemester", new Date(2028, 1, 10))!;
    expect(ymd(r.from)).toBe("2027-12-01");
    expect(ymd(r.to)).toBe("2028-02-29");
  });

  it("custom: 返 null（由 UI 接管日历选择）", () => {
    expect(presetToRange("custom")).toBeNull();
  });
});

describe("date-range serialize/parse roundtrip", () => {
  it("serializeRange → parseRange 等价", () => {
    const r: DateRange = { from: new Date(2026, 4, 17, 0, 0, 0), to: new Date(2026, 4, 17, 23, 59, 59, 999) };
    const s = serializeRange(r);
    const back = parseRange(s)!;
    expect(back.from.getTime()).toBe(r.from.getTime());
    expect(back.to.getTime()).toBe(r.to.getTime());
  });

  it("parseRange: 缺字段 / 非法日期 / from>to 全部返 null", () => {
    expect(parseRange({ from: undefined, to: "2026-05-17" })).toBeNull();
    expect(parseRange({ from: "not-a-date", to: "2026-05-17" })).toBeNull();
    expect(parseRange({ from: "2026-05-18T00:00:00Z", to: "2026-05-17T00:00:00Z" })).toBeNull();
  });
});

describe("date-range compare offsets", () => {
  const base: DateRange = { from: new Date(2026, 4, 1), to: new Date(2026, 4, 31, 23, 59, 59) };

  it("yoyOf: 减 1 年", () => {
    const r = yoyOf(base);
    expect(yr(r.from)).toBe(2025);
    expect(yr(r.to)).toBe(2025);
  });

  it("momOf: 减 1 个月", () => {
    const r = momOf(base);
    expect(mo(r.from)).toBe(4);
  });

  it("wowOf: 减 7 天", () => {
    const r = wowOf({ from: new Date(2026, 4, 17), to: new Date(2026, 4, 17, 23, 59) });
    expect(ymd(r.from)).toBe("2026-05-10");
  });

  it("compareOf: none 返 null，其余分发到对应 helper", () => {
    expect(compareOf("none", base)).toBeNull();
    expect(yr(compareOf("yoy", base)!.from)).toBe(2025);
  });
});
