/**
 * 校英 SchoolIn — 年级 + 班级归一化解析器
 *
 * 把学生 `grade` / `schoolClass` 两个纯文本字段统一解析为
 *   (normalizedGrade: number | null, normalizedClassNo: number | null)
 *
 * 归一化映射（仅覆盖幼儿园 / 小学 / 初中；高中显式返 null）：
 *   幼儿园：小班=-3 / 中班=-2 / 大班=-1 / 学前班≈-1
 *   小学：  一年级=1 ... 六年级=6
 *   初中：  初一/七年级=7 ... 初三/九年级=9
 *   高中：  null（高一/高二/高三/十年级 等一律 null）
 *
 * 兼容写法举例：
 *   ("三年级", "2班") → (3, 2)
 *   ("3年级", "2 班") → (3, 2)
 *   (null, "三(2)班")  → (3, 2)
 *   (null, "3(2)")     → (3, 2)
 *   (null, "3-2")      → (3, 2)
 *   ("初一", "(2)班")  → (7, 2)
 *   ("七年级", "2班")  → (7, 2)
 *   ("大班", null)     → (-1, null)
 *   ("高一", "(1)班")  → (null, 1)（年级 null，班号仍能解析）
 */

const CN_DIGIT_MAP: Record<string, number> = {
  零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3,
  四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

/** 中文/阿拉伯数字字符串 → 整数；支持 0-99。失败返 null */
export function cnDigitToNum(raw: string): number | null {
  if (!raw) return null;
  const text = raw.trim();
  // 阿拉伯数字优先（直接 parseInt）
  const arabic = text.match(/^\d+$/);
  if (arabic) return parseInt(text, 10);

  // 单字中文
  if (text.length === 1 && CN_DIGIT_MAP[text] !== undefined) return CN_DIGIT_MAP[text];

  // "十" / "十X"
  if (text === "十") return 10;
  if (text.length === 2 && text.charAt(0) === "十") {
    const ones = CN_DIGIT_MAP[text.charAt(1)];
    if (ones !== undefined && ones >= 1 && ones <= 9) return 10 + ones;
  }
  // "X十" / "X十Y"
  if (text.length >= 2 && text.charAt(1) === "十") {
    const tens = CN_DIGIT_MAP[text.charAt(0)];
    if (tens === undefined || tens < 2 || tens > 9) return null;
    if (text.length === 2) return tens * 10;
    const ones = CN_DIGIT_MAP[text.charAt(2)];
    if (ones === undefined) return null;
    return tens * 10 + ones;
  }
  return null;
}

/**
 * 解析年级
 * @param rawGrade       学生 `grade` 字段原文（如 "三年级"）
 * @param rawSchoolClass 学生 `schoolClass` 字段原文（如 "2班"）
 * @returns 归一化年级（-3 ~ 9）；高中或无法识别返 null
 */
export function normalizeGrade(
  rawGrade?: string | null,
  rawSchoolClass?: string | null,
): number | null {
  const text = [(rawGrade ?? "").trim(), (rawSchoolClass ?? "").trim()]
    .filter(Boolean)
    .join(" ");
  if (!text) return null;

  // 1. 显式高中/大学过滤（必须先判断，避免被"一/二/三"误命中）
  if (
    /(高中|高[一二三123]|十年级|十一年级|十二年级|10\s*年级|11\s*年级|12\s*年级|大学|本科)/.test(text)
  ) {
    return null;
  }

  // 2. 幼儿园
  if (/小班/.test(text)) return -3;
  if (/中班/.test(text)) return -2;
  if (/大班/.test(text)) return -1;
  if (/学前/.test(text)) return -1;

  // 3. 初中："初一/初二/初三" 或 "初1/初2/初3"
  const chuMatch = text.match(/初\s*([一二三123])/);
  if (chuMatch) {
    const n = cnDigitToNum(chuMatch[1]);
    if (n !== null && n >= 1 && n <= 3) return 6 + n;
  }

  // 4. "X年级" / "X 年级"（数字或中文均可）
  const yearMatch = text.match(/([一二三四五六七八九]|\d+)\s*年级/);
  if (yearMatch) {
    const n = cnDigitToNum(yearMatch[1]);
    if (n !== null) {
      if (n >= 1 && n <= 9) return n;
      return null; // 10+ 视为高中或非法
    }
  }

  // 5. 小学X（如 "小学三"）
  const xiaoMatch = text.match(/小学\s*([一二三四五六1-6])/);
  if (xiaoMatch) {
    const n = cnDigitToNum(xiaoMatch[1]);
    if (n !== null && n >= 1 && n <= 6) return n;
  }

  // 6. 短"X年X班"形式（如 "三年2班"）
  const shortYearMatch = text.match(/([一二三四五六七八九]|\d+)\s*年\s*(?:\d+|[一二三四五六七八九十]+)\s*班/);
  if (shortYearMatch) {
    const n = cnDigitToNum(shortYearMatch[1]);
    if (n !== null && n >= 1 && n <= 9) return n;
  }

  // 7. 孤立"X(Y)" 形式（如 "三(2)班" "3(2)"）— schoolClass 写全的兼容写法
  const isolatedParenMatch = text.match(/(?:^|[^一二三四五六七八九十年级\d])\s*([一二三四五六七八九]|\d+)\s*[（(]/);
  if (isolatedParenMatch) {
    const n = cnDigitToNum(isolatedParenMatch[1]);
    if (n !== null && n >= 1 && n <= 9) return n;
  }

  // 8. "X-Y" 形式（年级-班号），仅当整串就是这格式
  const dashMatch = text.match(/^(\d+)\s*[-－]\s*\d+\s*$/);
  if (dashMatch) {
    const n = parseInt(dashMatch[1], 10);
    if (n >= 1 && n <= 9) return n;
  }

  return null;
}

/**
 * 解析班号
 * @param rawSchoolClass 学生 `schoolClass` 字段原文
 * @returns 班号 1-99；失败返 null
 */
export function normalizeClassNo(rawSchoolClass?: string | null): number | null {
  const text = (rawSchoolClass ?? "").trim();
  if (!text) return null;

  // 1. 带"班"字（最常见，最高优先级）：X班 / X 班 / (X)班
  //    前缀允许任意非数字字符（中文括号、年级文字等），班号采用最后一个匹配组
  const classMatches = text.matchAll(/(\d+|[一二三四五六七八九十]+)\s*班/g);
  let lastClassNo: number | null = null;
  for (const m of classMatches) {
    const n = cnDigitToNum(m[1]);
    if (n !== null && n >= 1 && n <= 99) lastClassNo = n;
  }
  if (lastClassNo !== null) return lastClassNo;

  // 2. "（X）" 全/半角括号（如 "三(2)"）
  const parenMatch = text.match(/[（(](\d+|[一二三四五六七八九十]+)[）)]/);
  if (parenMatch) {
    const n = cnDigitToNum(parenMatch[1]);
    if (n !== null && n >= 1 && n <= 99) return n;
  }

  // 3. "X-Y" 形式（仅取后半为班号）
  const dashMatch = text.match(/^(\d+)\s*[-－]\s*(\d+)\s*$/);
  if (dashMatch) {
    const n = parseInt(dashMatch[2], 10);
    if (n >= 1 && n <= 99) return n;
  }

  // 4. 整串就是纯数字 / 纯中文数字（如 "2" "二"）— prod 存量数据常见写法
  const pureNumMatch = text.match(/^\s*(\d{1,2})\s*$/);
  if (pureNumMatch) {
    const n = parseInt(pureNumMatch[1], 10);
    if (n >= 1 && n <= 99) return n;
  }
  const pureCnMatch = text.match(/^\s*([一二三四五六七八九十]+)\s*$/);
  if (pureCnMatch) {
    const n = cnDigitToNum(pureCnMatch[1]);
    if (n !== null && n >= 1 && n <= 99) return n;
  }

  return null;
}

/** 组合解析器：同时返回年级 + 班号
 *  班号解析前会先把 grade 文字从 schoolClass 中剥离，避免"初一三班"中"初一"的"一"
 *  被误解析为班号 1。
 */
export function normalizeSchoolClass(opts: {
  grade?: string | null;
  schoolClass?: string | null;
}): { normalizedGrade: number | null; normalizedClassNo: number | null } {
  const { grade, schoolClass } = opts;
  // 剥离 schoolClass 里的 grade 文字（如 "初一三班" - "初一" = "三班"）
  const strippedClass = grade && schoolClass
    ? schoolClass.replace(grade.trim(), "")
    : schoolClass;
  return {
    normalizedGrade: normalizeGrade(grade, schoolClass),
    normalizedClassNo:
      normalizeClassNo(strippedClass) ??
      normalizeClassNo(schoolClass) ??
      normalizeClassNo(grade),
  };
}

const GRADE_LABELS: Record<number, string> = {
  [-3]: "幼儿园小班",
  [-2]: "幼儿园中班",
  [-1]: "幼儿园大班",
  1: "一年级", 2: "二年级", 3: "三年级",
  4: "四年级", 5: "五年级", 6: "六年级",
  7: "初一", 8: "初二", 9: "初三",
};

/** 年级整数 → 人类可读标签（用于 UI 显示） */
export function gradeLabel(g: number | null): string {
  if (g === null) return "未识别";
  return GRADE_LABELS[g] ?? "未识别";
}
