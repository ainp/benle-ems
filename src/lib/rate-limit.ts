/**
 * 简单的 Redis 滑动窗口计数限流（P3-6）
 *
 * 用于密码类端点（mini binduser）防离线撞库。复用 BullMQ 的 Redis 单例连接。
 *
 * 行为约定：
 *   - REDIS_URL 未配置（dev 可选）→ 直通不限流（不为加固功能强依赖 Redis）
 *   - Redis 故障 → fail-open 放行（限流是加固非核心鉴权，不能因 Redis 抖动阻断正常登录）
 *   - 计数键由调用方按维度拼（如 ip+username），首次 incr 设置 TTL=windowSec
 */

import { getRedisConnection } from "./jobs/redis";
import { env } from "./env";

/**
 * @param key       限流维度键（调用方拼 ip/username 等，函数内加 `rl:` 前缀）
 * @param limit     窗口内允许的最大次数
 * @param windowSec 窗口秒数
 * @returns true=允许；false=超限
 */
export async function checkRateLimit(
  key: string,
  limit: number,
  windowSec: number,
): Promise<boolean> {
  if (!env.REDIS_URL) return true;
  try {
    const redis = getRedisConnection();
    const rkey = `rl:${key}`;
    const n = await redis.incr(rkey);
    if (n === 1) await redis.expire(rkey, windowSec);
    return n <= limit;
  } catch (e) {
    console.error("[rate-limit] Redis 异常，fail-open 放行:", e instanceof Error ? e.message : e);
    return true;
  }
}
