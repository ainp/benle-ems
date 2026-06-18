/**
 * Next.js 15 instrumentation hook
 * - 仅在 nodejs runtime 启动 BullMQ 任务系统
 * - Edge runtime / build 时跳过
 *
 * 触发时机：每次 server 启动一次（Docker 容器启动 / 重启）
 *
 * 文档：docs/cron-catalog.md（铁律 20）
 */

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  // 启动期 env 强校验（INSTRUCTIONS §6.2）
  // 缺必填字段或 prod 缺关键字段时直接 throw，让容器 crash 暴露问题
  const { env } = await import("./lib/env");
  console.log(`[instrumentation] env 校验通过（NODE_ENV=${env.NODE_ENV}, RLS=${env.ENABLE_RLS}）`);

  // 双账户白名单配置校验（回应 Codex medium：启动期发现配置漂移/非法 JSON）
  // 配置非法 → console.error 报警；真正的 fail-closed 在下单/建班入口（命中现行品类必须写 accountType）。
  // 此处不 crash：历史业务不依赖该配置，整体可用性优先。
  try {
    const { validateDualAccountConfig } = await import("./lib/account-type");
    const r = await validateDualAccountConfig();
    console.log(`[instrumentation] 双账户白名单校验通过（来源=${r.source}，${r.ids.length} 个品类）`);
  } catch (e) {
    console.error("[instrumentation] ⚠️ 双账户白名单配置非法（现行体系下单/建班将 fail-closed 拒绝）:", e);
  }

  // 唯一开关：REDIS_URL 缺失即跳过；其他场景一律启动
  // 紧急关闭：移除容器 REDIS_URL 环境变量重启
  if (!env.REDIS_URL) {
    console.warn("[instrumentation] REDIS_URL 未配置，跳过 BullMQ 启动");
    return;
  }

  try {
    const { startJobSystem } = await import("./lib/jobs");
    await startJobSystem();
    console.log("[instrumentation] BullMQ 任务系统已启动");
  } catch (e) {
    console.error("[instrumentation] BullMQ 启动失败:", e);
  }
}
