/** 年级树形数据（学段 → 年级） */
export const GRADE_TREE = [
  { label: "幼儿园", children: ["小班", "中班", "大班"] },
  { label: "小学", children: ["一年级", "二年级", "三年级", "四年级", "五年级", "六年级"] },
  { label: "初中", children: ["七年级", "八年级", "九年级"] },
] as const;

/** 年级升级顺序（每年 9/1 按此顺序自动升一级） */
export const GRADE_UPGRADE_ORDER = [
  "小班", "中班", "大班",
  "一年级", "二年级", "三年级", "四年级", "五年级", "六年级",
  "七年级", "八年级", "九年级",
  "毕业",
] as const;

/** 所有可选年级值（不含"毕业"） */
export const ALL_GRADES = GRADE_UPGRADE_ORDER.filter((g) => g !== "毕业");

/** 根据年级值获取带学段的显示文本 */
export function getGradeDisplay(grade: string): string {
  for (const group of GRADE_TREE) {
    if ((group.children as readonly string[]).includes(grade)) {
      return `${group.label} / ${grade}`;
    }
  }
  if (grade === "毕业") return "毕业";
  return grade;
}
