/**
 * Redis 连接单例（BullMQ 共用）
 *
 * - 来自 docker-compose 环境变量 REDIS_URL=redis://:password@redis-claude:6379
 * - BullMQ 要求 maxRetriesPerRequest=null（避免 worker 长时间阻塞时被 ioredis 抛错）
 * - 仅在 nodejs runtime 加载（被 instrumentation.ts 守卫）
 */

import IORedis, { type Redis } from "ioredis";
import { env } from "@/lib/env";

let connection: Redis | null = null;

export function getRedisConnection(): Redis {
  if (connection) return connection;
  const url = env.REDIS_URL;
  if (!url) {
    throw new Error("[jobs:redis] REDIS_URL 未配置；检查 docker-compose 或 .env.{development,production}.local");
  }
  connection = new IORedis(url, {
    maxRetriesPerRequest: null, // BullMQ 硬性要求
    enableReadyCheck: true,
    lazyConnect: false,
  });
  connection.on("error", (err) => {
    console.error("[jobs:redis] connection error:", err.message);
  });
  connection.on("connect", () => {
    console.log("[jobs:redis] connected");
  });
  return connection;
}

export async function closeRedisConnection(): Promise<void> {
  if (connection) {
    await connection.quit();
    connection = null;
  }
}
