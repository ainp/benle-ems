# M2.6 方案 C — 全仓 RLS + deny-by-default 渐进式执行计划

> 状态：**草案待审批**（用户 2026-05-26 已选定方案 C，待批准执行计划后才动代码）
> 上游：plan_franchise.md M2.6 / MEMORY 铁律 19（schema 走 migrate）
> 定位：DB 层 RLS 作为应用层 where 注入（M2.5 已全仓）之上的**第二道强制隔离**，最终去 fail-open。

---

## 0. 现状事实（已查证 2026-05-26）

| 项 | 数字 | 含义 |
|---|---|---|
| prod org | 4（1 direct + 3 franchisee） | 已非单租户，加盟商实体已建 |
| 多-org 用户 | **0** | 每受限用户最多绑 1 org → RLS 单值 `current_org_id` 当前够用 |
| service 文件 | 94 | 改造面 |
| `prisma.` 调用 | 672 | 上下文注入目标 |
| 交互式事务 `$transaction(async tx=>)` | 89 | **每处需在 fn 头注入 set_config** |
| raw SQL（queryRaw/executeRaw） | 13 | 需在 tx 内或包 bypass |
| M2.5 已接 org-scope where | 33 service | 应用层第一道已就位 |
| cron job | 8（4 个用 prisma） | 必须包 withRlsBypass |

**RLS 基建现状（M1.3）**：12 表 `ENABLE+FORCE` + 三态 fail-open policy（`enforce_rls != 'true'` 第一段直通）+ `ems_app` 非 super role + `prisma-rls.ts` helper（withOrgScope/withRlsBypass/activateOrgScopeInTx）。`ENABLE_RLS=false` 默认关。**全仓 service 均未接 helper**。

**两套同名 withOrgScope**：
- `org-scope.ts`（M2.5）= where 注入，`prisma.xx`，无事务 — 已全仓
- `prisma-rls.ts`（M1.3）= 事务 + SET ROLE + set_config，要求 `tx.xx` — 未接

---

## 1. 核心机制决策（阶段 0 必须 spike 验证）

**痛点**：672 处 `prisma.xx` 调用不可能逐个改签名为 `tx.xx`。

**选型：AsyncLocalStorage（ALS）+ Prisma `$extends` 数组事务自动注入**（Prisma 官方 RLS 扩展模式）

```ts
// (1) 请求级中间件 / withAuth 包装：把 { orgId, bypass } 存入 ALS
orgContext.run({ orgId: ctx.orgIds[0] ?? null, bypass: ctx.orgScopeAll }, () => handler())

// (2) prisma 单例 $extends，query hook 对「非事务的顶层操作」自动包数组事务：
//     set_config 与真实 query 进同一 batch transaction → 同连接 → SET LOCAL 生效
$extends({ query: { $allOperations: async ({ args, query }) => {
  const c = orgContext.getStore()
  if (!ENABLE_RLS || !c) return query(args)        // 无上下文 = 裸跑（cron 显式 bypass）
  if (c.bypass) { /* batch: set bypass + query */ }
  else          { /* batch: SET LOCAL ROLE ems_app + set_config(org) + query */ }
}}})
```

**89 处交互式事务的特殊处理**：`$transaction(async tx=>)` 内的 `tx.xx` 不能再嵌套 `$transaction`。这 89 处需在 fn 开头手动注入一行 `await activateOrgScopeInTx(tx, orgId)`（helper 已存在）。模式统一，可批量改。

**阶段 0 spike 出口标准（dev，三场景全绿才进阶段 1）**：
1. 非事务调用：ALS 设 orgA → 只见 orgA 数据；设 orgB → 只见 orgB；跨 org 查 0 行
2. 交互式事务：fn 头 activateOrgScopeInTx 后，tx 内写入被 WITH CHECK 拦跨 org
3. bypass：ALS bypass=true → 见全量；cron 无 ALS → 走显式 withRlsBypass 见全量
4. 嵌套/性能：确认 $extends 不会对交互式事务内操作二次包裹报错；单请求延迟增量可接受
   ⚠️ 若 spike 证伪「数组事务自动注入」（如 Prisma 6 行为变化），回退备选：每请求一个 interactive transaction + ALS 存 tx + prisma Proxy 路由（service 零改但请求包长事务）

---

## 2. 阶段划分（每阶段独立可交付 + ENABLE_RLS 秒级回滚）

- **阶段 0 — 机制 spike（dev）**：写 `prisma-rls-context.ts`（ALS）+ extension 原型 + `verify-rls-mechanism-dev.mjs`。出口：上节 4 项全绿。**这是 go/no-go 关卡**。
- **阶段 1 — 请求上下文管线**：ALS 接入 withAuth + withMiniAuth；prisma 单例挂 extension（ENABLE_RLS 守卫）。dev 回归（关 flag 行为不变 + 开 flag 隔离生效）。
- **阶段 2 — 89 处交互式事务接入**（分 4 子批，按域）：
  - 2A 资金：finance-refund / finance-payment / order-crud / order-approval / deposit / order-query
  - 2B 教务：schedule-attendance / schedule.mutations / class-hour-* / remedial / class
  - 2C 线索/学生：lead / visit / follow-up / student / agreement
  - 2D 作业/其他：homework / course-spu / combination …
  每子批：加 activateOrgScopeInTx + dev 验证「事务内跨 org 写被 WITH CHECK 拦」。
- **阶段 3 — cron/worker/脚本 bypass**：8 job + outbox-worker + 所有 admin 回填脚本入口包 withRlsBypass（或 ALS bypass）。dev 验证 cron 仍能跨 org 跑。
- **阶段 4 — raw SQL 13 处审计**：逐个确认在 ALS 上下文事务内 / 否则显式包 bypass。
- **阶段 5 — prod 影子模式（强制关卡，1~2 周）**：prod `ENABLE_RLS=true` 但 **policy 仍 fail-open**。新增监控：cron `rls-shadow-audit` 扫「12 表是否出现本不该可见的 0 行查询 / null-org 行 / set_config 缺失连接」并告警 super_admin。出口：**连续 N 天 0 漏报**才进阶段 6。
- **阶段 6 — deny-by-default 切换**：migration DROP+CREATE 12 policy 去掉 fail-open 第一段（`enforce_rls != 'true'` 直通段），改为「未设上下文即拒」。prod 灰度 + 即时回滚 migration 备好。verify prod。

---

## 3. 风险与回滚

| 风险 | 缓解 |
|---|---|
| 遗漏路径在阶段 6 后 deny → 全挂 | 阶段 5 影子模式 + 审计 cron 必须 0 漏报；阶段 6 前不切 deny |
| 长事务/连接池锁 | 阶段 0 spike 测性能；数组事务而非长交互事务 |
| 嵌套事务报错 | 89 处用 activateOrgScopeInTx（不嵌套 $transaction） |
| 多-org 用户出现 → 单值 current_org_id 不够 | 当前 0 个；阶段 1 加断言 orgIds.length<=1（受限用户）；未来需多值则 policy 改 `= ANY(...)` |
| 回滚 | 每阶段 `ENABLE_RLS=false` 秒级关停；阶段 6 migration 可逆 |

**口径对齐**：RLS `current_org_id` 单值必须与 M2.5 `orgIds[0]` / getOrgIdBySchedule 同一真理源（参照 todo.md:218 的 4A v5 教训，禁止从 class.campus 关系链重新派生）。

---

## 4. 预估
阶段 0~1：~2 天 ｜ 阶段 2：~3 天 ｜ 阶段 3~4：~1.5 天 ｜ 阶段 5：挂机 1~2 周（仅监控）｜ 阶段 6：~0.5 天。
**纯开发 ~7 天 + 影子观察期 1~2 周**。分多次交付，每阶段一个 commit + Codex stop-time review。
