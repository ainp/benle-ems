/**
 * 学校字典 city 归一化 — 唯一字典源（UI 导入）的服务端强制规范化。
 *
 * 中国地级市名去「市」后缀 + trim，使 SchoolDict.city 统一为「珠海/东莞/中山/武汉」形态，
 * 与迁移别名匹配键 (city, name, level) 对齐（03_students 用归一化后的 city 比对旧库学校串）。
 *
 * 下沉到服务端写路径（importSchoolDicts / createSchoolDict / addToDictAndEnable）后，
 * 无论 UI Excel 写「珠海」还是「珠海市」，入库一律「珠海」——规则由代码强制，杜绝双源漂移。
 * （取代已退役的 import-school-dicts.ts:normalizeCity；唯一字典源 = UI 导入。）
 */
export function normalizeSchoolCity(city: string): string {
  return city.trim().replace(/市$/, "");
}
