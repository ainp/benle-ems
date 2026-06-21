// 双账户模型(常规课 / 假期课)— 现行体系课时账户的核心 helper
//
// 账户 = 学生 × 顶级课程品类(rootCategory) × {regular 常规课, holiday 假期课}
// 归并规则(按 OrderItemPeriod.season,全局统一无例外):
//   春(spring) / 秋(autumn) / rolling(null) → 常规课
//   暑(summer) / 寒(winter)                → 假期课
//
// 设计要点(回应 Codex 对抗审查 medium):
// - 「某条数据走新还是老逻辑」的真相源是该行自身的 accountType 字段,**不是**运行时白名单。
// - 白名单只在「下单 / 建班生成新数据、决定要不要打 accountType 标记」这一刻使用。
// - 白名单配置存在但非法 → 抛错 fail-closed(绝不静默回退老逻辑生成脏数据);缺失 → 用代码默认值兜底。

import { prisma } from "@/lib/prisma";
import type { Prisma, PrismaClient } from "@prisma/client";
import {
  DUAL_ACCOUNT_WHITELIST_KEY,
  DEFAULT_DUAL_ACCOUNT_ROOT_CATEGORY_IDS,
  parseDualAccountWhitelist,
} from "@/lib/account-type-constants";

type Db = PrismaClient | Prisma.TransactionClient;

// 纯常量 / 纯函数（client-safe）统一在 account-type-constants.ts，这里 re-export 全部
// 让服务端既有 import 路径（"@/lib/account-type"）与行为完全不变。
export * from "@/lib/account-type-constants";

// 进程内缓存(下单/选班/扣课时热路径);写入白名单后须调 invalidateDualAccountWhitelistCache 主动失效
const CACHE_TTL_MS = 5 * 60 * 1000;
let whitelistCache: { value: string[]; expiresAt: number } | null = null;

export function invalidateDualAccountWhitelistCache() {
  whitelistCache = null;
}

/**
 * 读现行体系顶级品类白名单。
 * - 配置存在 → 严格解析(非法则抛错 fail-closed)。
 * - 配置缺失 → 用代码默认值(不会因配置漂移而误判现行品类 → 不静默回退)。
 */
export async function getDualAccountRootCategoryIds(db: Db = prisma): Promise<string[]> {
  if (whitelistCache && whitelistCache.expiresAt > Date.now()) return whitelistCache.value;
  const row = await db.systemConfig.findUnique({
    where: { key: DUAL_ACCOUNT_WHITELIST_KEY },
    select: { value: true },
  });
  const value = row?.value == null ? [...DEFAULT_DUAL_ACCOUNT_ROOT_CATEGORY_IDS] : parseDualAccountWhitelist(row.value);
  whitelistCache = { value, expiresAt: Date.now() + CACHE_TTL_MS };
  return value;
}

/** 顶级品类 id 是否属于现行体系(命中白名单) */
export async function isDualAccountRootCategory(
  rootCategoryId: string | null | undefined,
  db: Db = prisma,
): Promise<boolean> {
  if (!rootCategoryId) return false;
  const ids = await getDualAccountRootCategoryIds(db);
  return ids.includes(rootCategoryId);
}

/**
 * 把任意 categoryId 解析到顶级品类 id(向上追溯一层,与 class-hour-generator 现有逻辑一致)。
 * 无 parentId 即自身为顶级。
 */
export async function resolveRootCategoryId(
  categoryId: string | null | undefined,
  db: Db = prisma,
): Promise<string | null> {
  if (!categoryId) return null;
  const cat = await db.courseCategory.findUnique({
    where: { id: categoryId },
    select: { parentId: true },
  });
  return cat?.parentId ?? categoryId;
}

/** 课程(经 categoryId 解析顶级品类)是否属于现行体系 */
export async function isDualAccountByCategoryId(
  categoryId: string | null | undefined,
  db: Db = prisma,
): Promise<boolean> {
  const rootId = await resolveRootCategoryId(categoryId, db);
  return isDualAccountRootCategory(rootId, db);
}

/** 课程(经 courseId → categoryId → 顶级品类)是否属于现行体系 */
export async function isDualAccountByCourseId(
  courseId: string | null | undefined,
  db: Db = prisma,
): Promise<boolean> {
  if (!courseId) return false;
  const course = await db.course.findUnique({
    where: { id: courseId },
    select: { categoryId: true },
  });
  return isDualAccountByCategoryId(course?.categoryId, db);
}

/**
 * 启动期 / 迁移期校验:配置存在则必须合法(否则抛错 fail-closed);缺失则用默认值。
 * 由 instrumentation 启动钩子 + seed 脚本调用。
 */
export async function validateDualAccountConfig(
  db: Db = prisma,
): Promise<{ ok: true; source: "config" | "default"; ids: string[] }> {
  const row = await db.systemConfig.findUnique({
    where: { key: DUAL_ACCOUNT_WHITELIST_KEY },
    select: { value: true },
  });
  if (row?.value == null) {
    return { ok: true, source: "default", ids: [...DEFAULT_DUAL_ACCOUNT_ROOT_CATEGORY_IDS] };
  }
  return { ok: true, source: "config", ids: parseDualAccountWhitelist(row.value) };
}
