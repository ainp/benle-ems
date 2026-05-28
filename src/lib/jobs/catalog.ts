/**
 * Cron 任务目录（单一真理源）
 *
 * ⚠️ 任何新增/修改/删除必须同步更新 docs/cron-catalog.md（铁律 20）。
 *    否则 npm run build 阶段的 prebuild lint 会阻断部署。
 *
 * 字段强约束：缺任一字段都会 TypeScript 编译失败。
 *
 * schedule 三种形态：
 *   - { cron: "0 9 * * 1", tz: APP_TZ } — cron 表达式（≥ 分钟粒度）
 *   - { every: 5000 }                    — 毫秒间隔（亚分钟粒度，如 outbox-worker 5 秒）
 *   - null                              — 事件驱动 / 纯手动入队（不注册 RepeatJob，仅启动 worker
 *                                        消费业务代码 `q.add(...)` 推入的 job；如 franchise-data-export
 *                                        在合同终止时由 service 即时入队）
 */

export const APP_TZ = "Asia/Shanghai" as const;
export type AppTz = typeof APP_TZ;

export const JOB_ACTIONS = ["run", "pause", "resume", "retry-failed"] as const;
export type JobAction = (typeof JOB_ACTIONS)[number];
export function isJobAction(v: unknown): v is JobAction {
  return typeof v === "string" && (JOB_ACTIONS as readonly string[]).includes(v);
}

/** Worker 调用 handler 时透传的元数据 — 用于区分手动 (`:manual` 后缀) vs 自动触发 + 重试上下文 */
export interface JobInvocationContext {
  /** BullMQ job.name — 手动触发为 `${name}:manual`，自动触发为 `${name}` */
  jobName: string;
  /** 当前是第几次尝试（从 1 开始）— 业务可据此决定终态写入时机 */
  attemptsMade: number;
  /** 总允许尝试次数（来自 q.add 时的 attempts 选项，默认 1） */
  maxAttempts: number;
}

export type JobHandler = (
  payload?: Record<string, unknown>,
  ctx?: JobInvocationContext,
) => Promise<void>;

export interface JobConfig {
  /** 任务名（队列名同此） */
  name: string;
  /** 调度策略（null = 事件驱动，不自动调度，仅由业务代码主动 q.add 触发） */
  schedule:
    | { cron: string; tz: AppTz }
    | { every: number }
    | null;
  /** 一句话描述（与 docs/cron-catalog.md 表格一致） */
  description: string;
  /** 责任人/团队 */
  owner: string;
  /** 幂等保护手段（用于 Runbook 排查） */
  idempotencyKey: string;
  /** 故障处理手册（一行简述） */
  runbook: string;
  /** 是否允许通过 /admin/jobs UI 手动触发 */
  manualTriggerable: boolean;
  /** Worker 并发度，默认 1（同一时刻只跑一个，避免重复副作用） */
  concurrency?: number;
  /** lazy 加载业务函数 */
  handler: () => Promise<JobHandler>;
}

export const JOB_CATALOG: readonly JobConfig[] = [
  {
    name: "outbox-worker",
    schedule: { every: 5000 },
    description: "消费 outbox_events 表 pending 事件，按 topic 分发 handler（每 5 秒触发）",
    owner: "后端架构",
    idempotencyKey: "DB outbox_events.status + FOR UPDATE SKIP LOCKED",
    runbook: "失败：/admin/jobs → outbox-worker → Failed 查异常；批量重试 UPDATE outbox_events SET status='pending'",
    manualTriggerable: true,
    concurrency: 5,
    handler: async () => (await import("@/lib/cron/outbox-worker")).processOutbox,
  },
  {
    name: "release-pending",
    schedule: { cron: "*/1 * * * *", tz: APP_TZ },
    description: "撤销窗口 15 分钟过期释放：优惠券/优惠码/定金/支付单回到可用状态",
    owner: "订单/退款",
    idempotencyKey: "pendingReleaseAt 字段判 null",
    runbook: "极少失败；卡住时 /admin/jobs → release-pending → Add Job",
    manualTriggerable: true,
    handler: async () => (await import("@/lib/cron/release-pending")).releasePending,
  },
  {
    name: "expire-payments",
    schedule: { cron: "*/10 * * * *", tz: APP_TZ },
    description: "关闭过期支付单 + 自动取消 24h 未支付订单",
    owner: "订单/支付",
    idempotencyKey: "Payment status=0+expireTime<now；Order status=0+createdAt<24h（updateMany 条件去重）",
    runbook: "跳过的已消耗课时订单需财务手动走退款；prod 日志 grep '[job:expire-payments]'",
    manualTriggerable: true,
    handler: async () => (await import("@/lib/cron/expire-payments")).expireOverduePayments,
  },
  {
    name: "daily-metrics",
    schedule: { cron: "0 1 * * *", tz: APP_TZ },
    description: "凌晨 1 点：计算昨日取消量 + 3σ 异常检测，写 metrics_daily",
    owner: "报表/运营",
    idempotencyKey: "unique(metric,date,campusId)",
    runbook: "漏跑：/admin/jobs → daily-metrics → Add Job 重跑（业务函数内部按当日时间反推昨日）",
    manualTriggerable: true,
    handler: async () => (await import("@/lib/cron/daily-metrics")).computeDailyMetrics,
  },
  {
    name: "report-snapshot",
    schedule: { cron: "0 1 * * *", tz: APP_TZ },
    description: "凌晨 1 点：构建昨日财务报表快照（reconciled/in_flight/deferred/earned/goods/refund.type_*）",
    owner: "报表/财务",
    idempotencyKey: "report._sentinel 哨兵行",
    runbook: "重算：DELETE FROM metrics_daily WHERE metric LIKE 'report.%' AND date=...，再手动触发",
    manualTriggerable: true,
    handler: async () => (await import("@/lib/cron/report-snapshot")).rebuildReportSnapshots,
  },
  {
    name: "weekly-report-notification",
    schedule: { cron: "0 9 * * 1", tz: APP_TZ },
    description: "周一 09:00：给 super_admin/campus_admin 推送上周经营周报站内消息 + PDF 链接",
    owner: "报表/通知",
    idempotencyKey: "Notification.relatedType='weekly_report' + relatedId=上周一 ISO 日期",
    runbook: "漏推/重推：DELETE FROM notifications WHERE relatedType='weekly_report' AND relatedId=... 再手动触发",
    manualTriggerable: true,
    handler: async () => (await import("./definitions/report-notification")).runWeekly,
  },
  {
    name: "monthly-report-notification",
    schedule: { cron: "0 9 1 * *", tz: APP_TZ },
    description: "每月 1 号 09:00：上月经营月报推送 + PDF 链接",
    owner: "报表/通知",
    idempotencyKey: "Notification.relatedType='monthly_report' + relatedId=YYYY-MM",
    runbook: "同 weekly",
    manualTriggerable: true,
    handler: async () => (await import("./definitions/report-notification")).runMonthly,
  },
  {
    name: "yearly-report-notification",
    schedule: { cron: "0 10 1 1 *", tz: APP_TZ },
    description: "1 月 1 日 10:00（错峰 monthly 09:00）：去年经营年报推送 + PDF 链接",
    owner: "报表/通知",
    idempotencyKey: "Notification.relatedType='yearly_report' + relatedId=YYYY",
    runbook: "同 weekly",
    manualTriggerable: true,
    handler: async () => (await import("./definitions/report-notification")).runYearly,
  },
  {
    name: "monitor-organization-null",
    schedule: { cron: "0 * * * *", tz: APP_TZ },
    description: "每小时扫 13 张多租户表 organizationId NULL；任何残留即推 super_admin 站内消息（M1.2 B 路径兜底）",
    owner: "加盟模式 / 平台",
    idempotencyKey: "Notification.type='org_null_alert' + relatedId=YYYY-MM-DDTHH（小时粒度去重）",
    runbook: "收告警后：POST /api/admin/backfill-organization-layer { dryRun:false } 立即回填；扫 service 层找绕过 Extension 的 raw SQL 入口",
    manualTriggerable: true,
    handler: async () => (await import("./definitions/monitor-organization-null")).monitorOrganizationNull,
  },
  {
    name: "search-reindex",
    schedule: { cron: "0 3 * * *", tz: APP_TZ },
    description: "凌晨 3 点：全量重建 Meilisearch students/leads/orders 索引（兜底增量同步漂移）",
    owner: "搜索/平台",
    idempotencyKey: "Meili addDocuments 幂等 by primaryKey=id；initSearchIndexes catch 创建冲突",
    runbook: "失败：检查 meilisearch-claude 容器健康；手动触发 /api/admin/search/init（仅 super_admin）或 /admin/jobs → search-reindex → Add Job",
    manualTriggerable: true,
    handler: async () => (await import("./definitions/search-reindex")).rebuildAllSearchIndexes,
  },
  {
    name: "franchise-monthly-settlement",
    schedule: { cron: "0 2 1 * *", tz: APP_TZ },
    description: "每月 1 号 02:00：扫所有活跃加盟商，自动生成上月月度分润（status=1 待确认）+ 推送加盟商「请确认」站内消息；失败/无协议主体汇总告警 super_admin",
    owner: "加盟模式 / 财务",
    idempotencyKey: "FranchiseSettlement (organizationId, periodMonth) 唯一约束 + force=false；通知 relatedId=pending:<settlementId>",
    runbook: "失败 org 列表见 super_admin 站内消息（type=franchise_settlement_cron_summary）；补跑：/admin/jobs → franchise-monthly-settlement → 传 payload {periodMonth:'YYYY-MM'}；白名单单跑：payload {periodMonth, organizationIds:['orgId1']}；prod 通路验证：payload {dryRun:true} 仅扫主体不写库不发通知",
    manualTriggerable: true,
    handler: async () => (await import("./definitions/franchise-monthly-settlement")).runFranchiseMonthlySettlement,
  },
  {
    name: "franchise-data-export",
    schedule: null, // 事件驱动：由 enqueueDataExportJob(jobId) 入队，无周期触发
    description: "加盟商离场移交：消费 data_export_jobs 行，导出 6 sheet xlsx 上传七牛，写回 status=2 + filePath",
    owner: "加盟模式 / 财务",
    idempotencyKey: "DataExportJob.id；service 入口检查 status 跳过已 2/3 的 job",
    runbook: "失败 job 看 /admin/franchise/organizations/[id] → 数据移交 tab 红色 Badge + errorMessage；重试：DataExportJob.update status=0 后再 enqueueDataExportJob(jobId)；常见原因：七牛 AK/SK 缺失、Organization 不存在",
    manualTriggerable: false, // 不允许 /admin/jobs UI 手动入队（空 payload 会被 handler 直接 return）；要重跑走 POST /api/admin/data-exports
    handler: async () => (await import("./definitions/franchise-data-export")).runFranchiseDataExport,
  },
  {
    name: "franchise-data-export-sweeper",
    schedule: { cron: "*/5 * * * *", tz: APP_TZ },
    description: "每 5 分钟兜底：扫 data_export_jobs 中 status=0 且超 5min 未消费 + status=1 且 startedAt 超 30min 卡死的 Job，重新入队（BullMQ jobId 幂等去重）",
    owner: "加盟模式 / 财务",
    idempotencyKey: "BullMQ jobId='data-export_<id>' 唯一；已在队列中的重复 add 不会触发新执行",
    runbook: "正常无输出；prod 通路验证：payload {dryRun:true} 仅打印 queued/processing 卡住数；prod 排查：grep '[job:franchise-data-export-sweeper]'",
    manualTriggerable: true,
    handler: async () => (await import("./definitions/franchise-data-export-sweeper")).runFranchiseDataExportSweeper,
  },
  {
    name: "franchise-account-deactivator",
    schedule: { cron: "0 3 * * *", tz: APP_TZ },
    description: "每天 03:00：扫已停用加盟商，离场 ≥ 30 天则停用其全部关联用户（除 super_admin）+ 推送 HQ 财务站内通知",
    owner: "加盟模式 / 平台",
    idempotencyKey: "User.status update 幂等（仅 status=1 → 0）；通知 relatedId=deactivate:<orgId>:YYYY-MM 月粒度去重",
    runbook: "提前/补跑：/admin/jobs → franchise-account-deactivator → Add Job；prod 通路验证：payload {dryRun:true} 仅打印不写库；误停用：手动 User.status=1 + credentialVersion 不动",
    manualTriggerable: true,
    handler: async () => (await import("./definitions/franchise-account-deactivator")).runFranchiseAccountDeactivator,
  },
  {
    name: "franchise-revenue-anomaly",
    schedule: { cron: "0 3 1 * *", tz: APP_TZ },
    description: "每月 1 号 03:00（紧接月结 02:00 后）：扫上月所有加盟商月结，检测营收同比/环比异常（默认 ±20%）；触发即推 HQ 财务 + 该加盟商站内消息",
    owner: "加盟模式 / 财务",
    idempotencyKey: "Notification (type=franchise_revenue_anomaly, relatedId=anomaly:<settlementId>) + franchisee 端 per-user 检查 body.path['settlementId']",
    runbook: "误报：调 SystemConfig franchise_anomaly.threshold（默认 0.2）；漏报：调 franchise_anomaly.base_amount_cents（默认 100000 分=¥1000）；补跑：/admin/jobs → franchise-revenue-anomaly → 传 payload {periodMonth:'YYYY-MM'}；白名单：payload {periodMonth, organizationIds:['orgId1']}；prod 通路验证：payload {dryRun:true} 仅检测不发通知；汇总告警：super_admin 站内消息 type=franchise_revenue_anomaly_summary",
    manualTriggerable: true,
    handler: async () => (await import("./definitions/franchise-revenue-anomaly")).runFranchiseRevenueAnomaly,
  },
  {
    name: "rls-shadow-audit",
    schedule: { cron: "0 */6 * * *", tz: APP_TZ },
    description: "每 6 小时 RLS deny-by-default 巡检：policy/role 健康 + 注入链路端到端冒烟 + null-org 黑洞 + deny 生效（无上下文裸连接 0 行）；任一异常推 super_admin（M2.6 阶段 6）",
    owner: "加盟模式 / 平台",
    idempotencyKey: "Notification.type='rls_shadow_alert' + relatedId=YYYY-MM-DD（天粒度去重，每 6h 跑一天最多一条）",
    runbook: "收告警看 body.failures：policy/ENABLE+FORCE 漂移→比对 rls_deny_by_default migration 重建；null-org 黑洞→POST /api/admin/backfill-organization-layer { dryRun:false }；注入冒烟失败→疑似注入链路/ems_app grant 问题排查；deny 未生效（巡检④红）→查 deny migration 是否应用/policy 漂移；⚠️ 回滚只能灌 fail-open SQL（见 plan_m26_rls 阶段6），绝不能 ENABLE_RLS=false（裸跑+deny=全站 0 行）；prod 通路：/admin/jobs → rls-shadow-audit → Add Job",
    manualTriggerable: true,
    handler: async () => (await import("./definitions/rls-shadow-audit")).rlsShadowAudit,
  },
] as const;

const JOB_INDEX: Map<string, JobConfig> = new Map(
  JOB_CATALOG.map((j) => [j.name, j]),
);

export function findJob(name: string): JobConfig | undefined {
  return JOB_INDEX.get(name);
}

export function isCronSchedule(s: JobConfig["schedule"]): s is { cron: string; tz: AppTz } {
  return s !== null && "cron" in s;
}

export function isIntervalSchedule(s: JobConfig["schedule"]): s is { every: number } {
  return s !== null && "every" in s;
}

/** 事件驱动 / 纯手动型 job：catalog 注册了 worker 但不注册 RepeatJob */
export function isOnDemandSchedule(s: JobConfig["schedule"]): s is null {
  return s === null;
}
