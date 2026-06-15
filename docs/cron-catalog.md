# Cron 任务目录（单一文档真理源）

> **本文档与 `src/lib/jobs/catalog.ts` 是同一份事实的两种表达。任何 cron 任务的新增、修改、删除必须同步更新两处。否则 `npm run build` 阶段的 `prebuild` lint 脚本会阻断部署（铁律 20）。**

## 0. 总览与设计原则

| 维度 | 选型 |
|---|---|
| 调度引擎 | **BullMQ ≥ 5.x** + ioredis |
| 存储后端 | **redis-claude** 容器（专用，与未来业务缓存 Redis 物理隔离） |
| 时区 | **Asia/Shanghai**（每个 RepeatJob 显式声明，不依赖容器 TZ） |
| 启动入口 | `src/instrumentation.ts` → `src/lib/jobs/scheduler.ts` |
| 可视化 | Bull Board，路径 `/admin/jobs`，仅 `super_admin` 可见 |
| 多实例安全 | BullMQ 内置 jobId 去重 + 各 job DB 层幂等键双保险 |
| 失败处理 | 指数退避重试 → dead-letter（保留 7 天）→ 日志告警（docker logs；项目不接入 Sentry） |
| dev 默认 | 启用（lessons #166 周报 link bug 是典型 prod-only 漏检的反例） |
| prod 默认 | 启用 |

### 设计原则
1. **cron 表达式即文档**：摒弃旧版"每 1h 自检 + 内部窗口判定"的劣化模拟，所有时间表型任务直接用 cron 表达式精准触发。
2. **catalog 类型强约束**：`{name, cron, description, owner, idempotencyKey, runbook, manualTriggerable}` 字段缺失即 TypeScript 编译失败。
3. **文档与代码绑定**：本表与 `catalog.ts` 由 `scripts/check-cron-catalog-sync.mjs` 强一致校验。

---

## 1. 任务清单

### 1.1 高频间隔型（Worker，无 cron 表达式）

| name | 触发 | 描述 | owner | 幂等键 | Runbook |
|---|---|---|---|---|---|
| `outbox-worker` | 队列驱动 / 入队即消费 | 消费 `outbox_events` 表的 pending 事件，按 topic 分发到 handler。失败指数退避重试 5 次后进入 dead-letter | 后端架构 | DB `outbox_events.status` + `FOR UPDATE SKIP LOCKED` | 查看失败：进 `/admin/jobs` → outbox-worker → Failed Tab；手动重试单条；批量重试用 SQL `UPDATE outbox_events SET status='pending', nextRetryAt=NOW(), retryCount=0 WHERE id=...` |

### 1.2 定时间隔型（RepeatJob，每 X 分钟）

| name | cron 表达式 | 描述 | owner | 幂等键 | Runbook |
|---|---|---|---|---|---|
| `release-pending` | `*/1 * * * *` | 撤销窗口（15 分钟）过期释放：优惠券/优惠码/定金/支付单回到可用状态 | 订单/退款 | `pendingReleaseAt` 字段判 null 后清空 | 极少失败；若卡住手动触发 `/admin/jobs` → release-pending → Add Job |
| `expire-payments` | `*/10 * * * *` | 关闭过期支付单 + 自动取消 24h 未支付订单 | 订单/支付 | Payment `status=0 + expireTime<now`、Order `status=0 + createdAt<24h`（updateMany 条件本身去重）；副作用：cancelOrder 内部已检查课时是否消耗 | 跳过的"已消耗课时"订单需财务手动走退款；查 prod 日志 grep `[cron:expire-payments]` |

### 1.3 定时时间表型（RepeatJob，每日/周/月/年）

| name | cron 表达式 (TZ=Asia/Shanghai) | 描述 | owner | 幂等键 | Runbook |
|---|---|---|---|---|---|
| `daily-metrics` | `0 1 * * *` | 凌晨 1 点：计算昨日取消量 + 3σ 异常检测，写入 `metrics_daily` 表 | 报表/运营 | `unique(metric,date,campusId)` | 漏跑：用 BullMQ 手动 `Add Job` 传 `{date:'2026-05-17'}` 重跑 |
| `report-snapshot` | `0 1 * * *` | 凌晨 1 点：构建昨日财务报表快照（reconciled / in_flight / deferred / earned / goods / refund.type_*） | 报表/财务 | `report._sentinel` 哨兵行 | 重算：删除目标日的 `metrics_daily WHERE metric LIKE 'report.%' AND date=...` 后手动触发 |
| `weekly-report-notification` | `0 9 * * 1` | 周一 09:00：给所有 super_admin/campus_admin 推送上周经营周报站内消息 + PDF 下载链接 | 报表/通知 | `Notification.relatedType+relatedId`（上周一 ISO 日期） | 漏推/重推：先 `DELETE FROM notifications WHERE relatedType='weekly_report' AND relatedId=...` 再手动触发；底层 helper：`runReportNotification('weekly')` |
| `monthly-report-notification` | `0 9 1 * *` | 每月 1 号 09:00：上月经营月报推送 + PDF 链接 | 报表/通知 | `relatedId=YYYY-MM`（上月） | 同 weekly |
| `yearly-report-notification` | `0 10 1 1 *` | 1 月 1 日 10:00（错峰 monthly 09:00）：去年经营年报推送 + PDF 链接 | 报表/通知 | `relatedId=YYYY`（去年） | 同 weekly |
| `search-reindex` | `0 3 * * *` | 凌晨 3 点：全量重建 Meilisearch students/leads/orders 索引（兜底增量同步漂移） | 搜索/平台 | Meili addDocuments 幂等 by `primaryKey=id`；`initSearchIndexes` catch 创建冲突 | 失败：检查 `meilisearch-claude` 容器健康；手动触发 `POST /api/admin/search/init`（仅 super_admin）或 `/admin/jobs → search-reindex → Add Job` |
| `monitor-organization-null` | `0 * * * *` | 每小时扫 13 张多租户表 organizationId NULL；任何残留即推 super_admin 站内消息（M1.2 B 路径兜底 Prisma Extension 漏点） | 加盟模式 / 平台 | `Notification.type='org_null_alert' + relatedId=YYYY-MM-DDTHH`（小时粒度去重） | 收告警后：`POST /api/admin/backfill-organization-layer { dryRun:false }` 立即回填；扫 service 层找绕过 Extension 的 raw SQL 入口 |
| `franchise-monthly-settlement` | `0 2 1 * *` | 每月 1 号 02:00：扫所有活跃加盟商（type=franchisee + status=1）自动生成上月月度分润（status=1 待确认）+ 推送加盟商「请确认」站内消息；失败/无协议主体汇总告警 super_admin（type=franchise_settlement_cron_summary） | 加盟模式 / 财务 | `FranchiseSettlement (organizationId, periodMonth)` 唯一约束 + `force=false`；触发后通知幂等键 = `pending:<settlementId>` | 失败 org 列表见 super_admin 站内消息；补跑：`/admin/jobs → franchise-monthly-settlement → Add Job` 传 payload `{periodMonth:'YYYY-MM'}` + **v8 守卫三选一**：`{dryRun:true}`（沙箱）/ `{organizationIds:['orgId1']}`（白名单）/ `{confirmFullRun:true}`（显式承担全部活跃加盟商生成月结+发通知责任，慎用）。手动触发**空 payload 或仅 periodMonth 会被守卫 throw 进 failed 队列**；cron 自动触发（无 `:manual` 后缀）走默认值不受影响；**prod 通路验证**：`{periodMonth:'2028-12', dryRun:true}` 远期+沙箱（零副作用）；UI 手动入口：`/admin/franchise/settlements`「生成本月月结」（仅 super_admin/hq_finance） |
| `franchise-revenue-anomaly` | `0 3 1 * *` | 每月 1 号 03:00（紧接月结 02:00 后）：扫上月所有加盟商月结，检测营收同比/环比异常（默认 ±20%）；触发即推 HQ 财务 + 该加盟商「营收异常」站内消息；汇总告警 super_admin（type=franchise_revenue_anomaly_summary） | 加盟模式 / 财务 | Notification `(type=franchise_revenue_anomaly, relatedId=anomaly:<settlementId>)` + franchisee 端 per-user 检查 `body.path['settlementId']`；HQ 端用 `notifyHqFinance` 内置 `(type, relatedId)` 一次性建 | 误报调阈值 SystemConfig `franchise_anomaly.threshold`（默认 `0.2`）；漏报调基数 `franchise_anomaly.base_amount_cents`（默认 `100000` 分=¥1000）；补跑：`/admin/jobs → franchise-revenue-anomaly → Add Job` 传 `{periodMonth:'YYYY-MM'}` + **v8 守卫三选一**：`{dryRun:true}`（沙箱）/ `{organizationIds:['orgId1']}`（白名单）/ `{confirmFullRun:true}`（显式承担对全部加盟商真发告警责任，慎用）。手动触发**空 payload 或仅 periodMonth 会被守卫 throw 进 failed 队列**；cron 自动触发（无 `:manual` 后缀）走默认值不受影响；**prod 通路验证**：`{periodMonth:'2028-12', dryRun:true}` 远期+沙箱（零副作用） |
| `franchise-account-deactivator` | `0 3 * * *` | 每天 03:00：扫已停用加盟商（type=franchisee + status=0），离场 ≥ 30 天则停用其 UserOrganization 关联的全部用户（除 super_admin）；同步推送 HQ 财务站内通知 | 加盟模式 / 平台 | User.status update 幂等（仅 1→0）；Notification relatedId=`deactivate:<orgId>:YYYY-MM` 月粒度去重 | 误停：手动 `User.status=1` 即可；prod 通路验证：`{dryRun:true}` 仅打印不写库；离场口径用 `FranchiseAgreement.terminatedAt` 最大值 fallback 到 `Organization.updatedAt` |
| `franchise-data-export-sweeper` | `*/5 * * * *` | 每 5 分钟兜底：扫 `data_export_jobs` 中 `status=0` 且超 5min 未消费 + `status=1` 且 `startedAt` 超 30min 卡死的 Job，重新入队（BullMQ jobId 幂等去重） | 加盟模式 / 财务 | BullMQ `jobId='data-export_<id>'` 唯一；已在队列中的重复 add 不会触发新执行 | 正常无输出；prod 通路验证：`{dryRun:true}` 仅打印 queued/processing 卡住数；prod 排查：`grep '[job:franchise-data-export-sweeper]'` |
| `rls-shadow-audit` | `0 */6 * * *` | 每 6 小时 RLS deny-by-default 巡检：① policy/role 健康（12 表 org_isolation policy + ENABLE+FORCE + ems_app 非 super/非 bypassrls）② 注入链路端到端冒烟（设 org→只见该 org / 设不存在 org→0 / 设 bypass→全量；基准经 bypass 事务）③ null-org 黑洞扫描（经 bypass 事务）④ deny-by-default 生效（无上下文裸连接对 RLS 表 0 行）；任一异常推 super_admin（M2.6 阶段 6，与 with-auth/mini-auth 请求侧 `[rls-shadow][ctx-missing]` 日志埋点构成双通道） | 加盟模式 / 平台 | `Notification.type='rls_shadow_alert' + relatedId=YYYY-MM-DD`（天粒度去重，每 6h 跑一天最多一条） | 收告警看 `body.failures`：policy/FORCE 漂移→比对 `rls_deny_by_default` migration 重建；null-org→`POST /api/admin/backfill-organization-layer { dryRun:false }`；注入冒烟失败→疑似注入链路/ems_app grant 问题排查；deny 未生效（巡检④红）→查 deny migration 是否应用/policy 漂移；⚠️ 回滚只能灌 fail-open SQL（见 `tasks/plan_m26_rls.md` 阶段6），**绝不能 `ENABLE_RLS=false`**（裸跑+deny=全站 0 行）；prod 通路：`/admin/jobs → rls-shadow-audit → Add Job` |

### 1.4 事件驱动型（Worker 启动但无周期触发，由业务代码即时入队）

| name | 入队方 | 描述 | owner | 幂等键 | Runbook |
|---|---|---|---|---|---|
| `franchise-data-export` | `enqueueDataExportJob(jobId)` — `terminateFranchiseAgreement` service 同事务 fire-and-forget（enqueue 失败写 `errorMessage` 由 `franchise-data-export-sweeper` 兜底）；UI 手动入口 `POST /api/admin/data-exports`（30 分钟幂等） | 消费 `data_export_jobs` 行（status=0→1→2/3），导出 6 sheet xlsx（students/orders/payments/refunds/class_hours/contracts）上传七牛 `franchise-exports/{orgCode}/{ts}_{jobId}.xlsx`，写回 status=2 + filePath + fileSize + rowCount + expiresAt(+7 天) | 加盟模式 / 财务 | `DataExportJob.id` + service 入口 status 守卫（仅 2 SUCCESS 跳过；0/1/3 都允许重跑） | 失败：UI `/admin/franchise/organizations/[id]` → 数据移交 tab 红色 Badge + errorMessage；BullMQ `attempts=3` 指数退避（5s/10s/20s），中间 attempt 仅 update errorMessage，最后 attempt 才写 status=FAILED；手动重试：`UPDATE data_export_jobs SET status=0 WHERE id=...` 等 sweeper 5min 内重启，或业务侧直接调 `enqueueDataExportJob(jobId)` |

> **未来扩展位**：若新增日报/季报/半年报，**只需** 在 `catalog.ts` 增加配置 + 复用 `runReportNotification(period)` helper + 本表追加一行，无需新建文件。
> 若新增其他事件驱动型 job（如「合同到期前 30 天自动续签提醒」），按 1.4 节模板追加，schedule=null + manualTriggerable 视场景决定。

---

## 2. 操作手册

### 2.1 新增一个 cron 任务（标准流程）
1. 在 `src/lib/jobs/definitions/<name>.ts` 写业务函数 `export async function run(payload?): Promise<void>`
2. 在 `src/lib/jobs/catalog.ts` 注册：
   ```ts
   {
     name: "my-new-job",
     cron: "0 3 * * *",
     description: "每日凌晨 3 点 xxxxx",
     owner: "yourname",
     idempotencyKey: "...",
     runbook: "...",
     manualTriggerable: true,
     handler: () => import("./definitions/my-new-job").then(m => m.run),
   }
   ```
3. **同步在本文档"1. 任务清单"对应小节追加一行**
4. `npm run build`：prebuild lint 会校验 catalog ↔ 本文档一致
5. dev 验证 → ssh-deploy → Playwright prod 验证

### 2.2 修改 / 删除任务
- 改 cron 表达式 / 描述：catalog.ts + 本文档同步改 → prebuild lint 验证
- 删除任务：catalog.ts 删条目 + 本文档删行 + 旧的历史 RepeatJob 在 BullMQ 中需要手动清理（管理 UI `/admin/jobs` 找到目标 RepeatJob → Remove）

### 2.3 紧急停止某个任务
- `/admin/jobs` → 选目标队列 → "Pause Queue"（无需部署）
- 修复后 → "Resume Queue"

### 2.4 手动重跑（补数据 / 验证）
- `/admin/jobs` → 选目标队列 → "Add Job" → 填 payload（如 `{date:'2026-05-15'}`）→ 立即触发

### 2.5 排查失败
- `/admin/jobs` → "Failed" Tab 查异常栈
- prod 容器日志：`docker logs app-claude 2>&1 | grep '[job:<name>]'`
- DB 副作用核对：用各 job 的"幂等键"列定位 DB 行

---

## 3. 多实例与一致性保证

| 场景 | 保护机制 |
|---|---|
| 多 app-claude 容器副本并发拉同一个 repeat job | BullMQ 用 `jobId = name:timestamp` 全局唯一，并发只会成功一个 |
| 单个 worker 处理中崩溃 | BullMQ `stalled` 检测 + 自动 requeue（默认 30s） |
| 业务层重复执行风险 | 各 job 在业务函数内部仍维持原幂等键（unique 约束 / sentinel / relatedId 等）— 双保险 |
| Redis 重启数据丢失 | AOF `everysec` 持久化 + Volume 挂载；丢的是最近 ≤1s 内未持久化的 repeat 触发，DB 层幂等保证不重复执行业务副作用 |

---

## 4. 与旧 `src/lib/cron/` 的对照表

| 旧实现 | 新实现 | 改动点 |
|---|---|---|
| `setInterval(fn, ms)` + index.ts 注册 | BullMQ `Queue.add('name', payload, { repeat: { pattern, tz } })` | 删 setInterval；cron 表达式取代毫秒间隔 |
| `runOnStart=false` + 1h 自检 + 内部窗口判定 | cron 表达式精准触发 | 删 shanghai-time.ts；删 weekly/monthly/yearly 三件套中的 `shouldTrigger` 判定 |
| `try { await fn() } catch console.error` | BullMQ 内置重试 + dead-letter | 失败状态变可视化（/admin/jobs） |
| 三件套 `computeWindow + notifyAdmins + link` 重复 | 抽 `runReportNotification(period: 'weekly'\|'monthly'\|'yearly')` helper | 消除 P2 重复 |
| `ENABLE_CRON=true` 才在 dev 启动 | dev 默认启动 | 提前发现 prod-only bug（lessons #166 反例） |
| 容器重启延迟最长 1h 触发 | repeat job 持久化在 Redis，重启 0 滞后 | 解决 P3 |

---

## 5. 变更日志（每次 cron 修改必须追加一行）

| 日期 | 变更 | 操作人 |
|---|---|---|
| 2026-05-18 | 初版：从 `src/lib/cron/` setInterval 迁至 BullMQ；8 任务全量迁移（outbox-worker + 7 RepeatJob）；新增 Bull Board 管理 UI；dev 17/17 + prod 22/22 全绿 | ainp |
| 2026-05-19 | 新增 `search-reindex` 每日 03:00 全量重建 Meilisearch 索引（兜底 student/lead/order CRUD fire-and-forget 增量同步漂移） | ainp |
| 2026-05-20 | 新增 `monitor-organization-null` 每小时扫 13 表 organizationId NULL（M1.2 B 路径决策后兜底 Prisma Client Extension 漏点；告警走站内消息小时粒度去重） | ainp |
| 2026-05-21 | M3-A 第三批：新增 `franchise-monthly-settlement` 每月 1 号 02:00 自动生成全部活跃加盟商上月月度分润；service 层 5 个状态机入口（generate/confirm/markPaid/markDispute/reopenFromDispute）接通站内消息触达（franchisee 端 + HQ 财务双端）；新增 `notify-franchise-users` + `notify-hq-finance` 两个通知 helper（按 UserOrganization.scopeRole 推送，区别于 RBAC role 的 notifyAdmins） | ainp |
| 2026-05-21 | M3-A v3（Codex stop-time review）：cron handler 加 `dryRun` + `organizationIds` payload 参数；prod smoke 改用 `{dryRun:true}` 通路验证，杜绝 prod 真实加盟商上线后 smoke 触发污染月结/通知的定时炸弹；catalog runbook + 本文档说明同步 | ainp |
| 2026-05-21 | M3-A 第四批：新增 `franchise-revenue-anomaly` 每月 1 号 03:00 自动扫上月所有加盟商月结，检测营收同比/环比异常（默认 ±20%）；触发即双端通知（HQ 财务 + 加盟商）；阈值/基数走 SystemConfig 可热调（`franchise_anomaly.threshold` + `franchise_anomaly.base_amount_cents`）；支持 `dryRun` + `organizationIds` payload；对齐 plan_franchise.md 5.3 节 | ainp |
| 2026-05-22 | M3-A v8（Codex stop-time review v8）：worker.ts 透传 `job.name` 给 handler；franchise 两个 cron handler 新增「手动触发守卫」—`:manual` 后缀 + 空 payload（或仅 periodMonth）会 throw 进 failed 队列；`franchiseCronPayloadSchema` 加 `confirmFullRun` 显式逃生通道；要求手动三选一：`dryRun=true` / `organizationIds` 非空 / `confirmFullRun=true`；cron 自动触发不受影响；dev 13/13 + prod 10/10 全绿 | ainp |
| 2026-05-22 | M4 加盟商离场移交：新增两个 job — `franchise-data-export`（事件驱动，schedule=null，首个 on-demand 模板；catalog/scheduler/admin-jobs 接入 null schedule 兼容）+ `franchise-account-deactivator`（cron 0 3 * * *，离场 30 天自动停用 UserOrganization 关联用户，除 super_admin）；新增第 1.4 节「事件驱动型」分类 | ainp |
| 2026-05-22 | M4 Codex stop-time review 修复：新增 `franchise-data-export-sweeper`（cron `*/5 * * * *`，兜底卡住 Job 重入队）+ `franchise-data-export` 加 `attempts=3` 指数退避 + worker 透传 attemptsMade/maxAttempts 给 handler（service 据此决定 catch 写 FAILED 终态时机）+ `terminateFranchiseAgreement` org.status 守卫（仅当无其他生效协议才下线，防误伤多续约场景）+ enqueue 失败写 errorMessage 留给 sweeper 重试 | ainp |
| 2026-05-27 | M2.6 阶段 5（prod 影子模式）：新增 `rls-shadow-audit`（cron `0 */6 * * *`，四项 DB 侧巡检 policy/role + 注入冒烟 + null-org + fail-open）+ with-auth/mini-auth 请求侧只读埋点 `[rls-shadow][ctx-missing]`；prod 开 `ENABLE_RLS=true` 进 14 天观察期，双通道连续 0 漏报后进阶段 6 deny-by-default | ainp |
| 2026-05-27 | M2.6 阶段 6（deny-by-default 终态）：`rls_deny_by_default` migration 去掉 policy 第①段 fail-open，无上下文连接由全可见翻转为 0 行 deny；`rls-shadow-audit` 巡检升级——②基准/③null-org 扫描改经 bypass 事务（deny 后裸查 RLS 表会 0 行假绿），④由「fail-open 兜底仍在」反转为「deny 生效（无上下文裸连接 0 行）」；`ENABLE_RLS` 固化恒 true（compose 默认改 `:-true`），回滚只能灌 fail-open SQL 不能关 flag | ainp |

---

## 6. 相关文档
- 实施清单：`tasks/todo.md`（本次迁移工程）
- 经验沉淀：`tasks/lessons.md`
- 部署手册：`docs/deploy-guide.md`
- 铁律 20：见 `CLAUDE.md` / `MEMORY.md`
