/**
 * BullMQ 任务系统启动入口
 *
 * 调用方：src/instrumentation.ts
 *
 * 顺序：
 *   1. 启动所有 Worker（消费）
 *   2. 注册 scheduled job 到 Redis（生产）
 *
 * 文档：docs/cron-catalog.md（铁律 20：cron 改动必须同步更新此文档）
 */

import { startAllWorkers, closeAllWorkers } from "./worker";
import { startScheduler, scrubObsoleteSchedulers } from "./scheduler";
import { closeAllQueues } from "./queue";
import { closeRedisConnection } from "./redis";
import { startBullBoardServer } from "./bull-board";

let started = false;

export async function startJobSystem(): Promise<void> {
  if (started) return;
  started = true;

  await startAllWorkers();
  await startScheduler();
  await scrubObsoleteSchedulers();
  // Bull Board sidecar：fire-and-forget，失败不阻塞主流程
  void startBullBoardServer().catch((e) => {
    console.error("[jobs] Bull Board sidecar 启动失败（不影响调度）:", e);
  });
  console.log("[jobs] system started");
}

export async function stopJobSystem(): Promise<void> {
  await closeAllWorkers();
  await closeAllQueues();
  await closeRedisConnection();
  started = false;
}

export { getQueue, getAllQueues } from "./queue";
export { JOB_CATALOG, findJob, isCronSchedule, isIntervalSchedule } from "./catalog";
