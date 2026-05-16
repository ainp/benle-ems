/**
 * 校英 SchoolIn 小程序端共享工具
 * 注：gradeLabel 必须与 src/lib/school-class-normalize.ts 同名函数保持一致
 *     （Taro 工程独立，无法跨 import — 任一端改动须两端同步）
 */

const GRADE_LABELS: Record<number, string> = {
  [-3]: "幼儿园小班",
  [-2]: "幼儿园中班",
  [-1]: "幼儿园大班",
  1: "一年级", 2: "二年级", 3: "三年级",
  4: "四年级", 5: "五年级", 6: "六年级",
  7: "初一", 8: "初二", 9: "初三",
};

export function gradeLabel(g: number | null): string {
  if (g === null) return "未识别";
  return GRADE_LABELS[g] ?? "未识别";
}

export interface SchoolItem {
  schoolDictId: string;
  name: string;
  level: string;
  city: string;
  district: string;
  studentCount: number;
  inOwnCampus: boolean;
}

export interface ClassItem {
  normalizedGrade: number | null;
  normalizedClassNo: number | null;
  label: string;
  studentCount: number;
}

export interface StudentBrief {
  id: string;
  name: string;
  grade: string | null;
  schoolClass: string | null;
  normalizedGrade: number | null;
  normalizedClassNo: number | null;
  campusName: string;
  salesUserNickname: string | null;
}
