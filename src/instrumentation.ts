/**
 * Next.js 15 instrumentation hook
 * - 仅在 nodejs runtime 启动 cron jobs
 * - Edge runtime / build 时跳过（避免引入 Node 模块导致 build 失败）
 *
 * 触发时机：每次 server 启动一次（Docker 容器启动 / 重启）
 */

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  // 仅在生产或显式开启时启动 cron（避免本地 dev 频繁重启刷屏）
  const enableCron =
    process.env.NODE_ENV === "production" || process.env.ENABLE_CRON === "true";
  if (!enableCron) {
    console.log("[instrumentation] cron 未启用（NODE_ENV != production 且 ENABLE_CRON != true）");
    return;
  }

  try {
    const { startCronJobs } = await import("./lib/cron");
    await startCronJobs();
    console.log("[instrumentation] cron jobs 已启动");
  } catch (e) {
    // cron 启动失败不应阻塞 server，仅记录
    console.error("[instrumentation] cron 启动失败:", e);
  }
}
