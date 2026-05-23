/**
 * BullMQ job：消费 data-export 队列，对单个 DataExportJob 行执行加盟商数据导出
 *
 * 调度：null（事件驱动） — 由 `enqueueDataExportJob(jobId)` 在合同终止时入队
 *
 * Payload：
 *   - jobId: string — DataExportJob 主键
 *
 * 幂等：service `exportFranchiseData` 内部检查 status，已成功/失败直接 return
 * 重试：BullMQ 默认 3 次指数退避（失败时 status=3 + errorMessage 持久化，UI 可见）
 */

import { exportFranchiseData } from "@/services/data-export.service";
import type { JobInvocationContext } from "@/lib/jobs/catalog";

export async function runFranchiseDataExport(
  payload?: Record<string, unknown>,
  ctx?: JobInvocationContext,
): Promise<void> {
  const jobId = typeof payload?.jobId === "string" ? payload.jobId : "";
  if (!jobId) {
    // 空 payload（如 scheduler 误调）— 静默跳过，避免抛错刷 failed 队列
    console.warn("[job:franchise-data-export] 空 payload，跳过（仅事件驱动入队）");
    return;
  }
  // 透传 BullMQ attempt 上下文 — service 据此判断是否最后一次失败才写 FAILED 终态
  await exportFranchiseData(jobId, {
    attemptsMade: ctx?.attemptsMade,
    maxAttempts: ctx?.maxAttempts,
  });
}
