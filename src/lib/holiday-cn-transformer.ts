/**
 * holiday-cn 数据转换工具
 *
 * 输入：holiday-cn 提供的单日数组（每个对象 {name, date, isOffDay}）
 * 输出：合并后的假期记录列表（连续 isOffDay=true 合并；isOffDay=false 单独成"补班"记录）
 *
 * 默认级别赋值：
 *  - 春节 / 劳动节 / 国庆 → level=1（强制停课）
 *  - 其他放假日 → level=2（建议停课）
 *  - 调休补班日（学生在校上课，机构无法排课）→ level=1（强制停课）
 */

export interface HolidayCnDay {
  name: string;
  date: string; // YYYY-MM-DD
  isOffDay: boolean;
}

export interface HolidayCnInput {
  year: number;
  days: HolidayCnDay[];
}

export interface HolidayPresetItem {
  name: string;
  startDate: string;
  endDate: string;
  level: 1 | 2;
  remark?: string;
}

/** 春节/劳动节/国庆默认强制停课，其他放假日建议停课 */
function isHardOffDay(name: string): boolean {
  return /春节|劳动节|国庆/.test(name);
}

/** 增加 1 天（YYYY-MM-DD） */
function addDay(dateStr: string, n: number): string {
  const d = new Date(dateStr + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function daysBetween(a: string, b: string): number {
  const da = new Date(a + "T00:00:00Z").getTime();
  const db = new Date(b + "T00:00:00Z").getTime();
  return Math.round((db - da) / 86_400_000);
}

/**
 * 转换：把 holiday-cn 单日数组合并成假期记录
 * - 连续相同 name + 相同 isOffDay 的日子合并为 1 条
 * - 放假记录命名："元旦"/"春节"/...
 * - 补班记录命名："元旦补班"/"春节补班"/...
 */
export function transformHolidayCn(input: HolidayCnInput): HolidayPresetItem[] {
  if (!input.days || input.days.length === 0) return [];

  // 1. 按日期升序
  const days = [...input.days].sort((a, b) => a.date.localeCompare(b.date));

  // 2. 合并连续段（同 name + 同 isOffDay + 日期连续）
  type Segment = { name: string; isOffDay: boolean; start: string; end: string };
  const segments: Segment[] = [];
  for (const d of days) {
    const last = segments[segments.length - 1];
    if (last && last.name === d.name && last.isOffDay === d.isOffDay && addDay(last.end, 1) === d.date) {
      last.end = d.date;
    } else {
      segments.push({ name: d.name, isOffDay: d.isOffDay, start: d.date, end: d.date });
    }
  }

  // 3. 转换成 HolidayPresetItem
  return segments.map((seg) => {
    const dayCount = daysBetween(seg.start, seg.end) + 1;
    if (seg.isOffDay) {
      const level: 1 | 2 = isHardOffDay(seg.name) ? 1 : 2;
      return {
        name: seg.name,
        startDate: seg.start,
        endDate: seg.end,
        level,
        remark: dayCount > 1 ? `${dayCount} 天` : "1 天",
      };
    }
    // 补班日 → 强制停课
    return {
      name: `${seg.name}补班`,
      startDate: seg.start,
      endDate: seg.end,
      level: 1,
      remark: "学生在校上课，机构停课",
    };
  });
}
