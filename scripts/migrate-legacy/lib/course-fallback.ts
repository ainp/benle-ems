/**
 * course-fallback.ts — 课时账户 courseId 解析链的规则③素材（06m 与 patch 共用）
 *
 * 旧 root_category_id → 新课程名（四桶兜底）。
 * 旧库 student_class_hour 每行必有 root_category_id 且仅 4 个值（2026-06-12 全表实证：
 * 65 英文戏剧课程 28502 行 / 62 其他课程 768 / 63 周边产品 262 / 66 中文戏剧课程 15）；
 * 周边产品(63) 的课时账户归「其他课程」。目标课程由 06_products 创建，按名称运行时解析。
 */
export const ROOT_CAT_COURSE_NAME: Record<string, string> = {
  "65": "【历史】英文戏剧课程",
  "66": "【历史】中文戏剧课程",
  "62": "【历史】其他课程",
  "63": "【历史】其他课程",
};
