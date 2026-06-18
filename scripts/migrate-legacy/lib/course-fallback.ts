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
 * 纳入双账户（正规课/假期课）的【历史】顶级品类名 —— 06m_class_hours 与 06n_dual_account_whitelist 共用，单一真相源。
 *
 * 决策 ③ 修订（用户 2026-06-18）：**仅英文戏剧 + 中文戏剧两个课程桶进双账户**（即 legacy 65→常规课67 /
 *   66→常规课68 这两类纯戏剧常规课）。**「【历史】其他课程(62)」整桶改走老逻辑**——因为它下面是戏剧营(70)/
 *   中文戏剧营(72)/戏剧社(80)/补充课包(73)/本乐学习力(79)，用户决定这些 + 周边(63) 全部 accountType=NULL。
 *   归账维度 = 英文戏剧(65) / 中文戏剧(66) 两个独立 rootCategory，各分正规/假期 → 学生最多 4 个戏剧账户（决定②a）。
 * 06m 据此 gate：课时 rootCategoryId 命中这 2 个品类才打 accountType；06n 据此 seed 白名单。
 * （历史修订前为三桶含「【历史】其他课程」，2026-06-18 缩为两桶，见 plan_dual_account / todo_dual_account_migration。）
 */
export const DUAL_ACCOUNT_LEGACY_ROOT_NAMES = [
  "【历史】英文戏剧课程",
  "【历史】中文戏剧课程",
] as const;
