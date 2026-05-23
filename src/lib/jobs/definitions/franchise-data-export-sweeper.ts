/**
 * BullMQ job：franchise-data-export 兜底 sweeper
 *
 * 调度：每 5 分钟（cron `<asterisk>/5 * * * *`，注册在 catalog.ts）
 *
 * 目的（Codex stop-time review 修复）：
 *   - 主路径 enqueueDataExportJob 失败（Redis 抖动 / app 进程崩在 enqueue 前）会留下 status=0 的孤儿 Job
 *   - schedule=null 事件驱动 job 没有 RepeatJob，孤儿会永远不被消费
 *   - 本 sweeper 5min 一次扫库 → 重新入队（BullMQ jobId 幂等，已在队列的不会重复触发）
 *
 * 扫描口径：
 *   - status=0（QUEUED）且 createdAt > 5 分钟前 → 入队
 *   - status=1（PROCESSING）且 startedAt > 30 分钟前 → 进程崩在执行中 → 入队
 *     （正常导出 < 1 分钟；30 分钟仍 PROCESSING 视为卡死）
 *
 * 幂等：BullMQ `jobId: "data-export_${id}"` 唯一去重；已成功/已失败的不会被扫到（status!=0/1）
 */

import { prisma } from "@/lib/prisma";
import { enqueueDataExportJob } from "@/services/data-export.service";
import {
  EXPORT_STATUS_QUEUED,
  EXPORT_STATUS_PROCESSING,
} from "@/schemas/data-export";

const QUEUED_STALE_MS = 5 * 60 * 1000; // 5 分钟
const PROCESSING_STALE_MS = 30 * 60 * 1000; // 30 分钟

export async function runFranchiseDataExportSweeper(payload?: Record<string, unknown>): Promise<void> {
  const dryRun = payload?.dryRun === true;
  const now = Date.now();

  const stuckQueued = await prisma.dataExportJob.findMany({
    where: {
      status: EXPORT_STATUS_QUEUED,
      createdAt: { lt: new Date(now - QUEUED_STALE_MS) },
    },
    select: { id: true, createdAt: true },
    take: 100,
  });

  const stuckProcessing = await prisma.dataExportJob.findMany({
    where: {
      status: EXPORT_STATUS_PROCESSING,
      startedAt: { lt: new Date(now - PROCESSING_STALE_MS) },
    },
    select: { id: true, startedAt: true },
    take: 100,
  });

  const total = stuckQueued.length + stuckProcessing.length;
  if (total === 0) {
    console.log("[job:franchise-data-export-sweeper] 无卡住 Job，跳过");
    return;
  }

  if (dryRun) {
    console.log(
      `[job:franchise-data-export-sweeper] dryRun queued=${stuckQueued.length} processing=${stuckProcessing.length}`,
    );
    return;
  }

  let requeued = 0;
  let failed = 0;
  for (const job of [...stuckQueued, ...stuckProcessing]) {
    try {
      await enqueueDataExportJob(job.id);
      requeued++;
    } catch (e) {
      failed++;
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`[job:franchise-data-export-sweeper] 重新入队 job=${job.id} 失败:`, msg);
    }
  }
  console.log(
    `[job:franchise-data-export-sweeper] requeued=${requeued} failed=${failed} (queued=${stuckQueued.length} processing=${stuckProcessing.length})`,
  );
}
