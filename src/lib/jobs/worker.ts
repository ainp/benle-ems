/**
 * Worker 注册中心
 *
 * 每个 catalog job 启动一个 Worker。
 * - concurrency 来自 catalog（默认 1，避免重复副作用；outbox-worker=5）
 */

import { Worker, type WorkerOptions } from "bullmq";
import { getRedisConnection } from "./redis";
import { runWithRlsBypass } from "@/lib/prisma-rls-context";
import { JOB_CATALOG, type JobConfig, type JobHandler } from "./catalog";

const workers: Worker[] = [];

async function buildWorker(cfg: JobConfig): Promise<Worker> {
  const handler: JobHandler = await cfg.handler();
  const opts: WorkerOptions = {
    connection: getRedisConnection(),
    concurrency: cfg.concurrency ?? 1,
  };
  const w = new Worker(
    cfg.name,
    async (job) => {
      const t0 = Date.now();
      try {
        // BullMQ `job.attemptsMade` 在 handler 执行**前**还未自增（仅失败落库时才 +1），
        // 所以执行第 N 次时 attemptsMade=N-1。我们对外暴露「当前是第几次（1-based）」语义，
        // handler 用 `attemptsMade >= maxAttempts` 判断「最后一次」时才不会少算一次。
        const attemptsMade = (job.attemptsMade ?? 0) + 1;
        const maxAttempts = job.opts?.attempts ?? 1;
        // M2.6 阶段 3(b)：cron/worker 无请求级 RLS 上下文。统一在此唯一 choke point 注入 bypass ALS，
        // 覆盖全部 catalog job + 手动触发（均经 BullMQ 入队 → 本 worker）。flag-off 时 no-op（无消费者）；
        // flag-on 时让 job 内的 runScopedTx 走 bypass 分支（否则 fail-closed 抛错），且 deny-by-default 阶段不被拒。
        await runWithRlsBypass(() =>
          handler(job.data ?? {}, { jobName: job.name, attemptsMade, maxAttempts }),
        );
        const ms = Date.now() - t0;
        if (ms > 1000) console.log(`[job:${cfg.name}] 完成（${ms}ms）`);
      } catch (e) {
        const ms = Date.now() - t0;
        const msg = e instanceof Error ? e.message : String(e);
        console.error(`[job:${cfg.name}] 失败（${ms}ms）:`, msg);
        throw e;
      }
    },
    opts,
  );
  w.on("failed", (job, err) => {
    const attempts = job?.attemptsMade ?? 0;
    const max = job?.opts?.attempts ?? 1;
    if (attempts >= max) {
      console.error(`[job:${cfg.name}] 进入 dead-letter（重试 ${attempts}/${max}）: ${err.message}`);
    }
  });
  w.on("error", (err) => {
    console.error(`[job:${cfg.name}] worker error:`, err.message);
  });
  return w;
}

export async function startAllWorkers(): Promise<void> {
  if (workers.length > 0) return;
  const built = await Promise.all(JOB_CATALOG.map(buildWorker));
  for (const w of built) workers.push(w);
  for (const cfg of JOB_CATALOG) {
    console.log(`[jobs] worker 已启动: ${cfg.name} (concurrency=${cfg.concurrency ?? 1})`);
  }
}

export async function closeAllWorkers(): Promise<void> {
  for (const w of workers) {
    await w.close();
  }
  workers.length = 0;
}
