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

/**
 * 纳入双账户（常规课/假期课）的【历史】顶级品类名 —— 06m_class_hours 与 06n_dual_account_whitelist 共用，单一真相源。
 *
 * 决策④（用户 2026-06-20）：**英文戏剧 + 中文戏剧 + 其他课程三桶全进双账户**，三类统一同一规则
 *   （rolling / 春 / 秋 → 常规课；暑 / 寒 → 假期课，即 seasonToAccountType 全局函数，逻辑不变）。
 *   即恢复 2026-06-18 决策③缩成两桶前的三桶设计——其他课程(62) 重新纳入归账。
 *   周边产品(63) 的课时账户仍由 ROOT_CAT_COURSE_NAME 并入「【历史】其他课程」，随其他课程一并归账（保住学生已购课时）。
 *   归账维度 = 英文戏剧(65) / 中文戏剧(66) / 其他课程(62) 三个独立 rootCategory，各分常规/假期。
 * 06m / 08a 据此 gate：课时 / 班级的 rootCategoryId 命中这 3 个品类才打 accountType；06n 据此 seed 白名单。
 * （沿革：初版三桶 → 2026-06-18 决策③缩两桶 → 2026-06-20 决策④恢复三桶，见 plan_other_course_dual_account。）
 */
export const DUAL_ACCOUNT_LEGACY_ROOT_NAMES = [
  "【历史】英文戏剧课程",
  "【历史】中文戏剧课程",
  "【历史】其他课程",
] as const;
