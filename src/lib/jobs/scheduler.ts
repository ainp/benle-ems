/**
 * RepeatJob 注册器
 *
 * 启动时把 catalog 中所有 job 的调度策略注册到 Redis。
 * BullMQ 用 jobId 做去重，重复 startScheduler() 幂等。
 *
 * 三种调度：
 *   - { cron, tz } → 用 BullMQ pattern + tz（≥分钟粒度，DST 安全）
 *   - { every }   → 用 BullMQ every ms（亚分钟粒度，如 outbox 5 秒）
 *   - null        → 事件驱动：worker 启动但不注册 RepeatJob（如 franchise-data-export）
 */

import { getQueue } from "./queue";
import { JOB_CATALOG, isCronSchedule, isOnDemandSchedule, type JobConfig } from "./catalog";

function repeatJobId(name: string): string {
  return `repeat:${name}`;
}

async function registerOne(cfg: JobConfig): Promise<void> {
  if (isOnDemandSchedule(cfg.schedule)) {
    console.log(`[jobs:scheduler] 跳过注册（事件驱动）: ${cfg.name}`);
    return;
  }
  const q = getQueue(cfg.name);
  const repeat = isCronSchedule(cfg.schedule)
    ? { pattern: cfg.schedule.cron, tz: cfg.schedule.tz }
    : { every: cfg.schedule.every };
  await q.add(cfg.name, {}, { jobId: repeatJobId(cfg.name), repeat });
  const desc = isCronSchedule(cfg.schedule)
    ? `${cfg.schedule.cron} ${cfg.schedule.tz}`
    : `every ${cfg.schedule.every}ms`;
  console.log(`[jobs:scheduler] 已注册: ${cfg.name} (${desc})`);
}

export async function startScheduler(): Promise<void> {
  await Promise.all(JOB_CATALOG.map(registerOne));
}

/**
 * 清理改 cron 表达式/every 后的旧 RepeatJob 残留
 *
 * BullMQ 在 q.add 时若 (jobName, pattern/every, tz) 三元组变化，会**新建**一个 RepeatJob
 * 而旧的不会被自动删除。本函数比对 catalog 当前值与 Redis 现存值，删除 mismatch 的。
 *
 * 注意：不能用 r.id 做判定 — `q.add` 的 jobId 参数对 repeat job 不生效，
 * RepeatableJob.id 是 BullMQ 内部 hash 出来的（与我们传入的 jobId 无关）。
 */
export async function scrubObsoleteSchedulers(): Promise<void> {
  await Promise.all(
    JOB_CATALOG.map(async (cfg) => {
      const q = getQueue(cfg.name);
      // 事件驱动 job：catalog 不期望任何 RepeatJob，全部当过期清理
      const sched = cfg.schedule;
      const onDemand = sched === null;
      const expectedPattern = sched !== null && isCronSchedule(sched) ? sched.cron : null;
      const expectedEvery = sched !== null && !isCronSchedule(sched) ? sched.every : null;
      const repeatables = await q.getRepeatableJobs();
      const obsolete = repeatables.filter((r) => {
        if (onDemand) return true;
        if (r.name !== cfg.name) return true; // 异名残留
        if (expectedPattern !== null && r.pattern !== expectedPattern) return true;
        if (expectedEvery !== null && (r.every == null || Number(r.every) !== expectedEvery)) return true;
        return false;
      });
      if (obsolete.length === 0) return;
      await Promise.all(
        obsolete.map(async (r) => {
          await q.removeRepeatableByKey(r.key);
          const sig = r.pattern ?? (r.every != null ? `every ${r.every}` : "?");
          console.log(`[jobs:scheduler] 清理过期 RepeatJob: ${r.name} (${sig})`);
        }),
      );
    }),
  );
}
