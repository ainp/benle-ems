// 双账户模型(常规课 / 假期课)— 纯常量 / 纯函数（client-safe，零 prisma 依赖）。
//
// 为什么独立成文件：account-type.ts 顶部 `import { prisma }` 会拖入 prisma-rls-context.ts
// 的 Node 专属 async_hooks，被客户端组件 import 时 webpack 打包失败。
// 这里只放浏览器也能安全运行的纯逻辑；account-type.ts re-export 本文件，
// 服务端 import 路径与行为完全不变。

// ============== 账户类型 ==============

export const ACCOUNT_TYPE = { REGULAR: "regular", HOLIDAY: "holiday" } as const;
export type AccountType = (typeof ACCOUNT_TYPE)[keyof typeof ACCOUNT_TYPE];

export const ACCOUNT_TYPE_LABELS: Record<AccountType, string> = {
  regular: "常规课",
  holiday: "假期课",
};

/**
 * season → accountType(纯函数,全局统一,无例外)。
 * 暑/寒 → 假期课;其余(春/秋/null=rolling)→ 常规课。
 */
export function seasonToAccountType(season: string | null | undefined): AccountType {
  return season === "summer" || season === "winter"
    ? ACCOUNT_TYPE.HOLIDAY
    : ACCOUNT_TYPE.REGULAR;
}

/** 运行期字符串守卫:仅接受 regular/holiday,其余返回 null(用于读 DB nullable 字段) */
export function toAccountType(s: string | null | undefined): AccountType | null {
  return s === ACCOUNT_TYPE.REGULAR || s === ACCOUNT_TYPE.HOLIDAY ? s : null;
}

// ============== 现行体系品类白名单（纯解析部分）==============

export const DUAL_ACCOUNT_WHITELIST_KEY = "dual_account_root_category_ids";

/** 代码默认值(SystemConfig 缺失时兜底;英文/中文戏剧课程两个顶级品类) */
export const DEFAULT_DUAL_ACCOUNT_ROOT_CATEGORY_IDS: readonly string[] = [
  "seed-cat-en-drama",
  "seed-cat-cn-drama",
];

/**
 * 严格解析白名单 value,失败抛错(fail-closed)。
 * 要求:合法 JSON、非空字符串数组。
 */
export function parseDualAccountWhitelist(raw: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`[dual-account] 白名单配置 ${DUAL_ACCOUNT_WHITELIST_KEY} 不是合法 JSON:${raw}`);
  }
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error(`[dual-account] 白名单配置 ${DUAL_ACCOUNT_WHITELIST_KEY} 必须是非空数组`);
  }
  if (parsed.some((x) => typeof x !== "string" || x.length === 0)) {
    throw new Error(`[dual-account] 白名单配置 ${DUAL_ACCOUNT_WHITELIST_KEY} 元素必须为非空字符串`);
  }
  return parsed as string[];
}
