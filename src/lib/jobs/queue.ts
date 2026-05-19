/**
 * Queue 注册中心（每个 job 一个独立 Queue）
 *
 * - 每个 job 一对一映射一个 Queue，简化 Bull Board UI 心智
 * - Queue 实例缓存，重复 getQueue 返回同一个
 * - 默认 job options：尝试 3 次 + 失败保留 7 天
 */

import { Queue, type QueueOptions } from "bullmq";
import { getRedisConnection } from "./redis";
import { findJob, JOB_CATALOG } from "./catalog";

const queues = new Map<string, Queue>();

export function getQueue(name: string): Queue {
  const cached = queues.get(name);
  if (cached) return cached;
  if (!findJob(name)) {
    throw new Error(`[jobs:queue] 未知任务名: ${name}（不在 catalog.ts 中）`);
  }
  const opts: QueueOptions = {
    connection: getRedisConnection(),
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: "exponential", delay: 30_000 }, // 30s, 60s, 120s
      removeOnComplete: { age: 24 * 3600, count: 1000 },
      removeOnFail: { age: 7 * 24 * 3600, count: 500 }, // 失败保留 7 天用于排查
    },
  };
  const q = new Queue(name, opts);
  queues.set(name, q);
  return q;
}

export function getAllQueues(): Queue[] {
  return JOB_CATALOG.map((j) => getQueue(j.name));
}

export async function closeAllQueues(): Promise<void> {
  for (const q of queues.values()) {
    await q.close();
  }
  queues.clear();
}
