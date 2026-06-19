// 续费门槛 — 纯常量（client-safe，零 prisma 依赖）。
//
// 为什么独立成文件：discount-eligibility.ts 顶部 `import { prisma }` 会拖入 Node 专属依赖，
// 迁移脚本（tsx）import 它会连带加载 app 运行时。这里只放常量，供 app 服务层与迁移脚本共用，
// 保证「续费判定门槛/历史口径」全仓单一真相源（同 account-type-constants.ts 模式）。

// 续费门槛 SystemConfig key（app 与迁移脚本都读同一 key → 线上改门槛两端同步生效）
export const RENEW_THRESHOLD_ROLLING_KEY = "renew_threshold_rolling";
export const RENEW_THRESHOLD_SEASONAL_KEY = "renew_threshold_seasonal";

// SystemConfig 缺失时的兜底默认值
export const DEFAULT_RENEW_THRESHOLD_ROLLING = 40;
export const DEFAULT_RENEW_THRESHOLD_SEASONAL = 30;

// 续费历史订单口径（用户决策 C）：已支付且未全退（5 准已支付待对账 / 10 已支付 / 20 已对账）
export const RENEW_HISTORY_ORDER_STATUSES = [5, 10, 20] as const;
