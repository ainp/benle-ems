/**
 * Cron 注册中心（最简实现，零外部依赖）
 *
 * 设计：
 * - 用 setInterval 实现周期性任务
 * - 每个 job 独立 try-catch，单 job 挂了不影响其他
 * - 启动时立即跑一次（catch up，避免容器重启期间漏跑）
 * - 单容器单进程：无并发问题；多实例需加 Postgres advisory lock
 *
 * 启动入口：src/instrumentation.ts 的 register()
 */

type JobFn = () => Promise<void>;

interface JobConfig {
  name: string;
  fn: JobFn;
  intervalMs: number;
  /** 启动时是否立即跑一次（catch up） */
  runOnStart?: boolean;
}

const jobs: { name: string; timer: NodeJS.Timeout }[] = [];
let started = false;

async function runSafely(name: string, fn: JobFn) {
  const t0 = Date.now();
  try {
    await fn();
    const ms = Date.now() - t0;
    if (ms > 1000) console.log(`[cron:${name}] 完成（${ms}ms）`);
  } catch (e) {
    console.error(`[cron:${name}] 失败:`, e);
  }
}

function registerJob(cfg: JobConfig) {
  if (cfg.runOnStart !== false) {
    // 异步触发首次执行，不阻塞启动
    void runSafely(cfg.name, cfg.fn);
  }
  const timer = setInterval(() => {
    void runSafely(cfg.name, cfg.fn);
  }, cfg.intervalMs);
  // 防止 Node 在闲置时退出
  if (typeof timer.unref === "function") timer.unref();
  jobs.push({ name: cfg.name, timer });
  console.log(`[cron] 已注册: ${cfg.name}（每 ${Math.round(cfg.intervalMs / 1000)}s）`);
}

/** 启动所有已配置的 cron jobs（幂等） */
export async function startCronJobs() {
  if (started) return;
  started = true;

  // 动态 import：避免 instrumentation.ts 在 Edge runtime 加载 node 模块
  const { expireOverduePayments } = await import("./expire-payments");
  const { processOutbox } = await import("./outbox-worker");
  const { releasePending } = await import("./release-pending");
  const { computeDailyMetrics } = await import("./daily-metrics");
  const { rebuildReportSnapshots } = await import("./report-snapshot");
  const { notifyWeeklyReportReady } = await import("./weekly-report-notification");

  registerJob({
    name: "expire-payments",
    fn: expireOverduePayments,
    intervalMs: 10 * 60 * 1000, // 10 分钟
  });
  registerJob({
    name: "release-pending",
    fn: releasePending,
    intervalMs: 60 * 1000, // 1 分钟
  });
  registerJob({
    name: "outbox-worker",
    fn: processOutbox,
    intervalMs: 5 * 1000, // 5 秒
  });
  // 每日任务用动态计算下次触发时间，间隔 1h 自检（避免错过）
  registerJob({
    name: "daily-metrics",
    fn: computeDailyMetrics,
    intervalMs: 60 * 60 * 1000, // 1 小时检查一次（内部判断是否已是新日 + 是否已计算过）
    runOnStart: false,
  });
  registerJob({
    name: "report-snapshot",
    fn: rebuildReportSnapshots,
    intervalMs: 60 * 60 * 1000, // 1 小时自检，内部按昨日 sentinel 防重
    runOnStart: false,
  });
  registerJob({
    name: "weekly-report-notification",
    fn: notifyWeeklyReportReady,
    intervalMs: 60 * 60 * 1000, // 1 小时自检，内部判定周一 9 点窗口 + relatedId 幂等
    runOnStart: false,
  });
}
