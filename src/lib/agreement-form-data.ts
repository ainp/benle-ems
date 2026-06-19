/**
 * 旧系统合同 form_data 解析（单一真相源）
 *
 * 背景：旧库 `trade_order_agreement.form_data` 是 MySQL JSON 列（mysql2 自动解析成对象），
 * 含整份协议快照 + 三张图片 URL。迁移脚本(05_orders)曾对「已是对象」的值再 `JSON.parse` 抛错
 * 把数据全丢（formDataJson=NULL + 结构化列从未提取）。本模块抽出纯映射函数，
 * 供回填脚本(06x) / 迁移脚本(05) / 按需 PDF 路由三处共用，杜绝口径漂移。
 *
 * ⚠️ 本文件必须是「纯函数 + 类型」，不得 import prisma / server-only 模块——
 *    迁移脚本(tsx)与 Next 运行时都会 import 它。
 */

/** 旧 form_data 形状（宽松，仅声明用到的字段） */
export interface LegacyAgreementFormData {
  student_name?: string | null;
  gender?: string | null; // "男" / "女"
  id_no?: string | null; // 学生身份证（本模块不回填，留作参考）
  day_of_birth?: string | null; // "2021-05-15"
  grade?: string | null; // "中班"
  school_name?: string | null;

  parent_name?: string | null;
  buyer?: string | null; // 乙方=家长，与 parent_name 通常一致
  buyer_id_no?: string | null;
  buyer_phone?: string | null;
  buyer_address?: string | null;
  parent_relation?: string | null;

  course_name?: string | null;
  course_year?: string | null; // "26"
  season?: string | null; // "年"
  stage?: number | string | null; // 期号
  period?: number | string | null; // 课时数
  period_price?: number | string | null; // 学费原价（元）
  material_price?: number | string | null; // 材料费（元）
  pay_price?: number | string | null; // 应付总额（元）
  total_price?: number | string | null; // 实付总额（元）

  pay_date1?: string | null; // "2026-06-06"
  signDate?: string | null; // ISO
  remark?: string | null;
  representative?: string | null; // 校方代表/经办人

  seal?: string | null;
  buyer_sign?: string | null; // 家长手写签名图 URL
  representative_sign?: string | null;

  [k: string]: unknown;
}

/**
 * 旧 form_data 归一化：mysql2 JSON 列已自动解析成对象 → 直用；字符串 → 兜底 parse；坏值/空 → null。
 * 杜绝 05_orders 历史 bug（对「已是对象」的值再 `JSON.parse` → 抛错 → 全量丢失）。
 */
export function parseLegacyAgreementFormData(raw: unknown): LegacyAgreementFormData | null {
  if (raw == null || raw === "") return null;
  if (typeof raw === "object") return raw as LegacyAgreementFormData;
  if (typeof raw === "string") {
    try {
      const o = JSON.parse(raw);
      return o && typeof o === "object" ? (o as LegacyAgreementFormData) : null;
    } catch {
      return null;
    }
  }
  return null;
}

/** 元（number 或 "200.00" 字符串）→ 分；无效返回 null */
export function yuanToCents(v: unknown): number | null {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v));
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

/** 解析日期字符串 → Date；无效返回 null。
 *  纯日期 YYYY-MM-DD 锚定到 UTC 正午，避免按 UTC 午夜解析后在 +8 时区显示掉到前一天（off-by-one）。 */
export function parseLegacyDate(v: unknown): Date | null {
  if (!v) return null;
  const s = String(v).trim();
  const norm = /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T12:00:00Z` : s;
  const d = new Date(norm);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** 旧 gender 文案 → Agreement/PDF 口径（0=女 1=男；其他 null） */
export function mapGender(v: unknown): number | null {
  if (v === "男") return 1;
  if (v === "女") return 0;
  return null;
}

/** course_year "26" → "2026"（已 4 位则原样） */
export function fullCourseYear(v: unknown): string {
  const s = String(v ?? "").trim();
  if (s.length === 2) return `20${s}`;
  return s;
}

const str = (v: unknown): string | null => {
  if (v == null) return null;
  const s = String(v).trim();
  return s === "" ? null : s;
};

/**
 * form_data → Agreement 结构化列（回填脚本 / 迁移脚本共用）。
 * 不含 status / orderItemPeriodId / signatureUrl / formDataJson —— 这些由调用方按各自上下文处理。
 */
export interface MappedAgreementFields {
  studentName: string | null;
  studentGender: number | null;
  studentBirthday: Date | null;
  studentGrade: string | null;
  studentSchool: string | null;
  parentName: string | null;
  parentIdNo: string | null;
  parentMobile: string | null;
  parentAddress: string | null;
  parentRelation: string | null;
  courseName: string | null;
  seasonTag: string | null;
  totalPeriod: number | null;
  totalAmount: number | null; // 分（实付总额，给卡片展示）
  materialFee: number | null; // 分
  payTime: Date | null;
  signedAt: Date | null;
}

export function mapFormDataToAgreementFields(fd: LegacyAgreementFormData): MappedAgreementFields {
  const period = fd.period != null && fd.period !== "" ? Math.round(Number(fd.period)) : null;
  return {
    studentName: str(fd.student_name),
    studentGender: mapGender(fd.gender),
    studentBirthday: parseLegacyDate(fd.day_of_birth),
    studentGrade: str(fd.grade),
    studentSchool: str(fd.school_name),
    parentName: str(fd.parent_name) ?? str(fd.buyer),
    parentIdNo: str(fd.buyer_id_no),
    parentMobile: str(fd.buyer_phone),
    parentAddress: str(fd.buyer_address),
    parentRelation: str(fd.parent_relation),
    courseName: str(fd.course_name),
    seasonTag: str(fd.season),
    totalPeriod: Number.isFinite(period as number) ? period : null,
    totalAmount: yuanToCents(fd.total_price), // 实付总额
    materialFee: yuanToCents(fd.material_price),
    payTime: parseLegacyDate(fd.pay_date1),
    // 签署日期：优先付款日（pay_date1 干净，签署=付款当天）；signDate 旧库有脏值（部分春季合同被填成年底），仅兜底
    signedAt: parseLegacyDate(fd.pay_date1) ?? parseLegacyDate(fd.signDate),
  };
}

/**
 * 视觉对齐展示值（按需 PDF 路由用）——还原旧版 PDF 的金额口径与备注/校方代表。
 * 新模板默认「应付=实付=学费+材料」、不渲染备注；迁移合同用这些值覆盖，做到与旧版一致。
 */
export interface LegacyDisplayValues {
  tuitionOriginalCents: number | null; // 学费原价（period_price）
  materialCents: number | null; // 材料费
  payableCents: number | null; // 应付总额（pay_price）
  actualPaidCents: number | null; // 实付总额（total_price）
  remark: string | null;
  representative: string | null; // 校方代表
  courseName: string | null;
  courseYear: string; // "2026"
  stage: number | null; // 期号
  periodHours: number | null;
}

export function extractLegacyDisplayValues(fd: LegacyAgreementFormData): LegacyDisplayValues {
  const stage = fd.stage != null && fd.stage !== "" ? Math.round(Number(fd.stage)) : null;
  const period = fd.period != null && fd.period !== "" ? Math.round(Number(fd.period)) : null;
  return {
    tuitionOriginalCents: yuanToCents(fd.period_price),
    materialCents: yuanToCents(fd.material_price),
    payableCents: yuanToCents(fd.pay_price),
    actualPaidCents: yuanToCents(fd.total_price),
    remark: str(fd.remark),
    representative: str(fd.representative),
    courseName: str(fd.course_name),
    courseYear: fullCourseYear(fd.course_year),
    stage: Number.isFinite(stage as number) ? stage : null,
    periodHours: Number.isFinite(period as number) ? period : null,
  };
}
