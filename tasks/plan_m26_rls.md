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

**阶段 0 spike 结论（已完成 — `dev-test-rls-mechanism` 15/15 全绿，commit 见 todo）**：

| 验证面 | 场景 | 结果 |
|---|---|---|
| 非事务 query 自动隔离 | 1/2/7/8（数组事务 + $extends 两条路径） | ✅ 只见本 org |
| bypass | 3/9 | ✅ 见全量 |
| 必须切 ems_app role（superuser 绕过 RLS） | 3b | ✅ 裸 superuser 见全量 |
| WITH CHECK 写拦截 | 4 | ✅ 跨 org 写被拦 |
| 交互事务内读隔离 | 5 | ✅ |
| 连接池不泄漏（SET LOCAL 事务级） | 6 | ✅ |
| 无上下文直通（flag-off/cron 态） | 10 | ✅ 见全量 |
| 性能增量 | — | ✅ +0.5~1.1ms |

**⚠️ 关键发现（场景 11 + 13，决定阶段顺序）**：
`$extends` query hook 在**交互式事务 `$transaction(async tx=>)` 内对 tx 操作也会触发**，
而 hook 内调的 `raw.$transaction([...])` 会**从连接池取另一条连接开独立事务** →
该操作**脱离外层事务**。场景 13 实证：外层 throw rollback 后，hook 内 create 的行**仍存在
（leakRows=1，未回滚）**。
→ **若阶段 1 直接全局挂 extension，flag-on 时现有 89 处资金事务原子性会被悄悄破坏**。
→ 交互事务**绝不能依赖 extension 自动注入**，必须「事务内直通 + 手动 `activateOrgScopeInTx`」
（场景 12 实证：手动激活后操作在外层 tx 同连接内隔离生效，原子性保持）。

**机制定型（含 spike 修正 + Codex 第 10/11 轮修复）**：
- **双客户端拆分**（`prisma-base.ts` + `prisma.ts`，消灭旁路的关键）：
  - `prismaTxBase`（prisma-base.ts，叶子模块）= 仅 `withOrgDerivation`、**永不**挂 RLS hook/守卫 → `runScopedTx` 的 `$transaction` 走它
  - `prisma`（prisma.ts）= 查询单例，阶段 1 = `withScopedTxGuard(prismaTxBase)`，阶段 2.5 改为 `withRlsInjection(prismaTxBase)`
- 非事务 query：经 `prisma` 上的 extension 自动注入（数组事务，阶段 2.5）
- 交互事务：收敛到统一入口 helper `runScopedTx` → `prismaTxBase.$transaction`（无 hook，不触发自动注入）
  + 进入后手动 `activateOrgScopeInTx`（外层 tx 同连接，原子性保持）+ ALS 置 `inScopedTx`
- **旁路 + 原子性逃逸双闭（守卫）**：`runScopedTx` 内若误用全局 `prisma.xx`，`prisma` 上的守卫检测 `inScopedTx`
  → **抛错**（fail-loud），杜绝「另取连接 → 逃逸外层事务（原子性）+ 绕过隔离（旁路）」。已删 `suppressAutoInject`
  （人为可遗漏开关 → 结构性旁路，见 lessons #196）
- **硬依赖**：全局挂 extension（`prisma=withRlsInjection(prismaTxBase)`）**必须在【全仓裸交互 + 数组事务】
  全部收敛到 `runScopedTx`（含跨 org/admin 入口的 `runWithRlsBypass` 包裹）之后**——否则 flag-on 时裸
  `prisma.$transaction(async tx=>)` 内的 tx.xx 会被 hook 偷连接破坏原子性（场景 13）。
  ⚠️ 「请求路径单 org 事务收敛（阶段 2）」**不等于**「全仓裸事务清零」：阶段 2 后仍有 ~13 处跨 org/admin/数组
  事务（user-transfer、franchise-agreement、class-levels、period-transfer reseq/repair、system-config、
  release-pending、admin/dev-test 端点）经扩展 `prisma` 单例，必须由阶段 3 一并收敛 → **阶段 3 必须先于阶段 2.5**
  （首次实现误把 2.5 排在 3 前、且误判已清零，被 Codex 拦截回退，见 §2 阶段 2.5 与 lessons #203）。
- **ALS→client/edge bundle 污染（已前置解决，阶段 2.5 必复现）**：prisma 单例挂任何 ALS-extension 会让
  `async_hooks` 经 prisma 渗入 edge（middleware→instrumentation→jobs 链）与 client（"use client" 组件 import
  prisma-importing service 的运行时值）编译。修复：裸 `async_hooks` + next.config edge `resolve.fallback.async_hooks=false`
  + client 安全常量抽纯模块。详见 lessons #196。
- 备选「每请求长事务 + ALS 存 tx + Proxy」未启用（spike 证明 extension 路径可行且开销可忽略）

---

## 2. 阶段划分（每阶段独立可交付 + ENABLE_RLS 秒级回滚）

- **阶段 0 — 机制 spike（dev）✅ 已完成**：`dev-test-rls-mechanism` 15/15 全绿。go（带 §1 设计约束）。
- **阶段 1 — 上下文管线 + 事务入口 helper（不全局挂 extension）✅ 已完成（含 Codex 第 10 轮旁路 + 第 11 轮原子性逃逸守卫 + ALS bundle 污染修复）**：`dev-test-rls-phase1` 15/15 + 本地 build ✓ + prod smoke 3/3 全绿。
  - 落地：`prisma-base.ts`（叶子，`prismaTxBase` 仅派生无 hook，runScopedTx 用，打破循环依赖）；`prisma.ts`（`prisma` 阶段1=`withScopedTxGuard(prismaTxBase)`，2.5 改 `withRlsInjection`）；
    `prisma-rls-context.ts`（ALS + `getRlsContext` + `runWithRlsContext` + `runWithRlsBypass` + `runScopedTx`→`prismaTxBase.$transaction`+`inScopedTx` + `withScopedTxGuard` + `withRlsInjection` 工厂只建不挂，**已删 suppressAutoInject**，裸 `async_hooks`）；
    `prisma-rls.ts` 改用 `prismaTxBase` + `rlsEnabled()`/`__setRlsEnabledForTest` 钩子；
    `with-auth.ts`/`mini-auth.ts` 入口包 `runWithRlsContext` + 受限多-org fail-closed 断言；
    `next.config.ts` edge `resolve.fallback.async_hooks=false`；`@/lib/schoolin-audit.ts` 抽 client 安全常量。
  - 验证：A 管线（withAuth 端到端 + runScopedTx 内上下文不变形）/ B runScopedTx（读隔离·bypass·WITH CHECK·原子性 rollback·无上下文 fail-closed）/ C 工厂三分支 + **C4/C5 守卫**（runScopedTx 内误用全局 hook client / 真实 prisma 单例 → 抛错，旁路+逃逸双闭）。
  - 关键证据：① B5 原子性 rollback 生效（leakRows=0）= spike 场景 13 正向对照；② C4/C5 守卫抛错 = 旁路+原子性逃逸双闭的硬证据（lessons #196）。
- **阶段 1 历史规划（保留备查）**：
  - `prisma-rls-context.ts`：ALS 存 `{ orgId, bypass, suppressAutoInject }` + `getRlsContext()`
  - `runScopedTx(fn)`：统一交互事务入口，进入时 ALS 设 `suppressAutoInject=true` +
    `activateOrgScopeInTx(tx, orgId)`（或 bypass），fn 用 tx.xx
  - extension 工厂（hook：无 ctx 或 `suppressAutoInject` → 直通；否则数组事务注入）—— **此阶段只建不挂**
  - withAuth / withMiniAuth：`orgContext.run({ orgId: orgIds[0], bypass: orgScopeAll }, handler)`
    + 受限用户 `orgIds.length <= 1` 断言
  - dev 验证：ALS 取值正确 + runScopedTx 隔离生效 + extension 工厂单测（mock ctx）
- **阶段 2 — 89 处交互事务收敛到 `runScopedTx`**（分 4 子批，按域；**必须先于阶段 2.5**）：
  - **2A 资金 ✅ 已完成（2026-05-26 prod 已上线）**：finance-payment(14) / finance-refund(9) / order-crud(2) / order-approval(2) / order-query(2) = **29 处**全部 `prisma.$transaction(async tx=>)` → `runScopedTx`。deposit 无独立事务（走 finance-payment）。
    - 动手前审计：29 处事务体**零残留 `prisma.xx`**，事务体内调用的 DB helper（generateClassHoursForOrder/recycleUnconsumedClassHours/tryActivateTransfersForOrder/activatePendingTransfers/resolveRefundOrgIdInTx/detachStudentFromClassIfNoActivePeriod）**全部接收 tx**，号码生成/计算/断言/支付 SDK 均纯函数 → 守卫不会误触发。
    - 验证：tsc 0 错 + 本地 build 222/222 + dev `verify-rls-phase1-dev` 15/15 回归 + `verify-partial-transfer-dev` 全绿（order-crud+transfer）+ `verify-m2-5-batch2-orders-dev` 28/28（createOrder/approve/reject/cancel/delete/resubmit/calculatePrice + 原子性 Case21-23）。flag-off 下行为不变、守卫始终在线无误触发。
    - **Codex 第 12 轮修复（无鉴权回调/cron 包 bypass）**：2A 收敛后，`handleAlipayNotify`/`handleWechatNotify`（支付回调路由，无 withAuth）+ cron `expire-payments`（调 cancelOrder）这三个**无 ALS 上下文**入口会在 RLS 开启时被 runScopedTx fail-closed 抛错。修复：两 notify 路由 + expire-payments body 显式包 `runWithRlsBypass`（flag-off no-op）。`release-pending`（数组事务非 runScopedTx）不抛错，留阶段 3。dev 新增 B7 正向对照、16/16。详见 lessons #197。commit 491083c。
  - **2B 教务 ✅ 已完成（2026-05-26 prod 已上线）**：schedule-attendance(3：batchAttendance/modifyAttendance/revokeAttendance) / class(4：createClass/updateClass/deleteClass/enrollStudents) / class-hour-adjust(2：createAdjust/reviewAdjust) / remedial(1：batchCreateRemedial) / schedule-homework(1：createHomework) = **11 处** `prisma.$transaction(async tx=>)` → `runScopedTx`。schedule.mutations 无交互事务。period-transfer(5 处)跨订单域、不在 2B 定义内，留后续划批。
    - **新模式：事务体内 fire-and-forget 通知须移体外**。reviewAdjust/batchAttendance/modifyAttendance 三处事务体内有 `void checkAndNotifySales/ParentLowBalance` + `sendRemedialCompleteNotification`，这些 helper 内部用全局 `prisma`。转 runScopedTx 后 fire-and-forget promise 继承 `inScopedTx=true` → 触发 withScopedTxGuard（虽被 helper 自带 try/catch 吞成日志、不崩溃，但通知永远发不出）。修：事务内收集待通知 ID，commit 后体外循环 `void` 调用——语义更正确（commit 后才通知、不读未提交数据、rollback 时不误发）。其余 8 处纯净机械替换、零行为变化。详见 lessons #198。
    - 验证：tsc 0 错 + 本地 build 通过 + dev verify-rls-phase1 16/16（B7/C4/C5 守卫在线）+ batch4a 45/45 + batch4b 38/38 + dev 日志零守卫误触发、零 unhandledRejection + prod rls-phase1 smoke 4/4 + schedule-count 只读 3/3。commit fbbca05。
  - **2C 线索/学生 ✅ 已完成（2026-05-27 prod 已上线）**：follow-up(1：createFollowUp) / lead(2：createLead/updateLead) / student(5：createStudent/updateStudent/updateStudentDetail/deleteStudent/transferStudentCampus) = **8 处** `prisma.$transaction(async tx=>)` → `runScopedTx`。visit.service / agreement.service **零交互事务**（agreement 的合同生成走 PDF service 无 tx）。
    - 动手前审计：8 处事务体**全是纯净机械替换**——`fireSearchSync`（lead/student 的搜索同步）一律在事务体**外**调用、不进 tx 体；事务体内**零全局 `prisma.xx`**、全部 `tx.xx`，守卫不误触发；无 fire-and-forget 通知（不同于 2B，无需移体外）。
    - **WITH CHECK 安全性审计**：事务内创建的 org 承载表只有 **students / leads**（均在 RLS policy 的 12 表内），二者与 Class 共用同一派生 case（`campusId → getOrgIdByCampus 否则 HQ`，见 deriveOrgId）→ withOrgDerivation 在 tx 内自动注入 org → 通过 WITH CHECK。其余创建表 **student_details / follow_ups / student_campus_transfers 均无 organizationId 列 → 无 RLS policy → WITH CHECK 不适用**；class_hours（deleteStudent 内）仅 updateMany、org 不变。
    - **franchise-agreement(1：terminateFranchiseAgreement) 明确排除**：它是 M2.4 **HQ 跨域管理域**（操作 organizations 生命周期 + raw SQL `SELECT FOR UPDATE` + franchise_agreements + data_export_jobs，这三表都**无 RLS policy**），语义是 HQ 对**另一个** org 做下线管理而非单 org 数据域内操作 → 归入**阶段 3 bypass**（与 cron/admin 脚本同类），**不**套 scoped runScopedTx。同 2B 把 period-transfer 排除的逻辑。
    - 验证：tsc 0 错 + 本地 build 成功 + dev `verify-rls-phase1` **18/18**（新增 **B9**：RLS 强开 + 真实 runScopedTx(scope=orgA) 内 `tx.student.create + tx.lead.create` 不传 org → 双行经 campusId 派生落 orgA + WITH CHECK 通过，复刻 createLead 写模式、与 B8(class) 同机制覆盖批2C 写表）+ leads-audit-fixes 的 3 项失败经 `git stash` 原始代码对比**证为预存在数据漂移、非本批回归** + prod smoke 全绿（Case3 /api/students 200 加载 student.service、/api/leads 200 加载 lead.service）。详见 lessons #200。
  - **2D 作业/商品/其他 ✅ 已完成（2026-05-27 prod 已上线）**：homework(4：createHomework/updateHomework/deleteHomework/submitHomework) / course-spu(2：createSku/updateSku) / combination(1：createCombination) / campus-school(1：addToDictAndEnable) / user(3：createUser/updateUser/deleteUser) / order-item-periods 路由(1：handlePatch 选班/改班) = **12 处** `prisma.$transaction(async tx=>)` → `runScopedTx`。
    - 动手前审计：12 处事务体**全是纯净机械替换**——事务体内**零全局 `prisma.xx`**（`getClassActiveStudentIds(tx,…)`/`assertRenewalPolicyValid(tx,…)` 均吃 tx）、全部 `tx.xx`；`notifyHomeworkAssigned`/`notifyHomeworkSubmitted`/`fireSearchSync` 一律在事务体**外** fire-and-forget（不同于 2B，无需移体外）；均有 ALS 上下文（withAuth/withMiniAuth 入口）。
    - **WITH CHECK 安全性审计**：事务内创建/更新的 org 承载 RLS 表**只有 `homeworks`**（createHomework）——Homework 走【独有派生 case】`data.classId → getOrgIdByClass`（与 2B/2C 的 campusId → getOrgIdByCampus 是不同代码路径），withOrgDerivation 在 tx 内经 classId 反查 class.org 自动注入 → 通过 WITH CHECK；updateHomework/deleteHomework 不改 org。其余写表 **course_skus / course_sku_period_templates / combinations / combination_skus / school_dicts / campus_schools / users / user_roles / user_campus / order_item_periods / class_students 全部不在 12 张 RLS 表内**（HQ 级目录/字典/用户/非 org-scoped 表）→ WITH CHECK 不适用，纯机械。
    - **收纳边界判据「事务内是否跨 org 操作 RLS 表」**：3 处明确排除 → 阶段 3 bypass / 单列批 2E：
      ① **user-transfer.executeTransfer 明确排除 → 阶段 3 bypass**：离职转岗对 `lead/order/schedule`（均 RLS 表）做 `updateMany`，语义是把离职人在**所有校区/org** 的业务一次性转走；若 scoped 到 current_org 会漏转其他 org 的行 → 孤儿。HQ 跨域操作（同 franchise-agreement）。
      ② **class-levels 路由 handleUpdate 明确排除 → 阶段 3 bypass**：改字典名后 `tx.class.updateMany` 级联**所有 org** 的班级（Class.level 存字符串）；scoped 会留下其他 org 班级的旧字符串 → 不一致。全局字典管理。
      ③ **period-transfer(5：274/388/634/739/781) 单列批 2E**：单 org 但跨订单域、复杂（partial-split + 触多张 RLS 表 orders/agreements/class_hours/refunds），需 2A 级 WITH CHECK 审计；2D 后经用户批准再做。
    - 验证：tsc 0 错 + 本地 build 成功 + dev `verify-rls-phase1` **19/19**（新增 **B10**：RLS 强开 + 真实 runScopedTx(scope=orgA) 内 `tx.homework.create` 不传 org → 经 `classId→getOrgIdByClass` 派生落 orgA + WITH CHECK 通过；自建 class+user 夹具走 raw 显式写 org，即时清理 homework→class→user，覆盖批2D 唯一 RLS 写表的独有派生路径）+ `verify-m2-5-batch4b-teaching-aux` **38/38**（含 createCombination/deleteCombination 跨 org 拒绝，证 combination.service 转换后行为不变）+ `verify-renewal-plan-sku` 2 项红经核查为**预存在脚本漂移**（断言 schema 里从来不存在的 `course_skus.isRenewalPlan` 列；createSku API 实际执行成功返回 isAnnualPlan=true；本批 course-spu diff 仅 3+/2- = import+2 处事务名替换、零业务逻辑） + prod `verify-rls-phase1` smoke 全绿 + `verify-2d-smoke-prod` 3/3（/api/courses + /api/combinations + /api/homeworks 转换后服务模块正常加载执行）。详见 lessons #201。
  - **2E 转期 ✅ 已完成（2026-05-27 prod 已上线）**：period-transfer(transferPeriod:275 / cancelTransfer:389 / completeDowngradeTransfer:635) = **3 处请求路径单 org 交互事务** `prisma.$transaction(async tx=>)` → `runScopedTx`。
    - 动手前审计：3 处事务体均纯净——helper 全吃 tx（settleTransferInTx/createUpgradeOrder/createDowngradeRefund/voidAndReplaceAgreementsForPeriod/syncClassHourForTransfer/reseqOrderItemPeriods/detachStudentFromClassIfNoActivePeriod 一律 `(tx,…)`）、事务体内零全局 `prisma.xx`；`triggerAgreementPdfGenerationAsync` 在事务体**外** fire-and-forget；3 个调用方（`/api/order-item-periods/[id]/transfer`、`.../transfer/cancel`、`/api/refunds/[id]`）全是 withAuth 请求路径 → ALS 上下文齐备（super_admin→bypass / 受限→orgIds[0]）。
    - **WITH CHECK 安全性审计**：事务内写的 org 承载 RLS 表全部**单 org**——`tx.order.create`(createUpgradeOrder) 经 campusId 自动派生；`tx.refund.create`(createDowngradeRefund) **显式** organizationId(resolveRefundOrgIdInTx)；`tx.agreement.create`(voidAndReplaceAgreementsForPeriod) 走【`data.orderId → getOrgIdByOrder`】派生 case（读 order.org，与 Payment 同函数、独立 model 分支）；`tx.agreement.updateMany`(作废)/`tx.classHour.update`/`tx.order.update`/`tx.refund.update` 均不改 org → 安全；`period_transfers / order_item_periods / class_students / class_hour_ledgers` 全不在 12 张 RLS 表。无跨 org 写。
    - **收纳边界判据「事务内是否跨 org 操作 RLS 表」**：2 处 admin 一次性迁移明确排除 → 阶段 3 bypass（同 2D 排除 user-transfer/class-levels 逻辑）：
      ① **reseqAllTransferredOrderItems(行 742) → 阶段 3 bypass**：扫全库 active 转期（跨 org），逐 orderItem 重排 seqNo；虽只写 order_item_periods(非 RLS)，但无单一 org 上下文（admin `/api/admin/reseq-transferred-periods` 入口）→ 阶段 3 统一包 withRlsBypass。
      ② **repairOrphanPendingTransfers(行 786) → 阶段 3 bypass**：扫全库孤儿 pending（跨 org），经 `activatePendingTransfers` 跨 org 写 agreements/class_hours(RLS) → 必须显式 bypass。已在两处加注释标记 defer 缘由（避免后人困惑同文件为何混用 prisma.$transaction 与 runScopedTx）。
    - 验证：tsc 0 错 + 本地 build 成功 + dev `verify-rls-phase1` **20/20**（新增 **B11**：RLS 强开 + 真实 runScopedTx(scope=orgA) 内 `tx.agreement.create` 不传 org → 经 `orderId→getOrgIdByOrder` 派生落 orgA + WITH CHECK 通过；自建 student+order 夹具走 raw 显式写 org，即时清理 agreement→order→student，覆盖批2E 关键派生 case）+ `verify-partial-transfer-dev` 全绿（transferPeriod→runScopedTx partial upgrade 创建 pending+补差订单 端到端）+ `verify-partial-refund-transfer-dev` 全绿（其 step⑤ 失败为**预存在脚本陈旧子串 bug**：脚本兜底找 `"未找到 spring 期"` 而 Phase 7 改后实际报错为 `"未找到完整未动的 spring 期…作差价参考"`，失败函数 previewTransfer 是**只读、我未转换**；已顺手把兜底子串改 `"作差价参考"` 修复）+ prod `verify-period-transfer-v2-prod-smoke` 全绿（preview 计算正常 + cancel 伪造 ID 走 cancelTransfer→runScopedTx 返回错误不改数据）+ prod `verify-rls-phase1` smoke 全绿。详见 lessons #202。
  每子批：迁移 `prisma.$transaction` → `runScopedTx` + dev 验证「事务内跨 org 写被 WITH CHECK 拦 + 原子性 rollback 正常」。
- **阶段 2.5 — 全局挂 withRlsInjection ✅ 已完成（2026-05-27，阶段 3 之后第二次尝试成功，commit e551654）**：
    - **本次（阶段 3 完成后）正式挂载**：`prisma.ts` 业务查询单例 `withScopedTxGuard(prismaTxBase)` → `withRlsInjection(prismaTxBase)`（守卫仍在 hook 首行，旁路+逃逸双闭不变；非事务 query 在 rlsEnabled() 为真时按 ALS 自动注入 set_config）。dev-test 端点删旧 C5、恢复 D 段（D1-D5 用**真实 prisma 单例**端到端验证全局挂载生效）。
    - **验证**：tsc 0 + build ✓ + dev `verify-rls-phase1` **24/24**（A4 + B1-11 + C1-4 + **D1-5**；**D2「真实 prisma scope=orgA 自动注入只见 1」是分水岭——阶段 1 此处为 2，挂载后为 1**，证明全局单例注入真正生效；D5 事务内误用真实 prisma.xx 仍被守卫抛错）+ flag-off 回归 `verify-partial-refund-transfer-dev` 全绿 + `verify-m2-5-batch2-orders-dev` **28/28**（含原子性 Case21-24 真删，证明挂载后 flag-off 零行为变化）+ prod 部署（flag-off 字节等价）+ prod `verify-rls-phase1` smoke 全绿（dev-test 403 守卫 + holidays 13 + students 82 经真实 withRlsInjection 单例无回归）。
    - **flag-off 安全性**：withRlsInjection hook 首行 `assertNoStrayQueryInScopedTx()` 后 `if (!rlsEnabled()) return query(args)`，与 withScopedTxGuard 字节级等价 → prod（ENABLE_RLS=false）零行为变化；隔离注入仅在 rlsEnabled() 为真（阶段 5 影子模式起）激活。详见 lessons #204、#205。
    - **下一步**：阶段 4 ✅ → 阶段 5（prod ENABLE_RLS=true 影子模式）🔄 已启动 2026-05-27 → 阶段 6（deny-by-default，需 14 天 0 漏报后用户批准）。
    - **历史（首次尝试被拦截回退，留档警示）**：
    - **2026-05-27 首次尝试（commit 876b5dc）被 Codex stop-time review 拦截并回退**：把 `prisma.ts` 改为 `withRlsInjection(prismaTxBase)` 后，Codex 指出「全局挂 withRlsInjection 的前置条件未满足」。复核属实——我此前用错误转义的 grep（`\.\$transaction` 在双引号里 `$t` 被吞）误判「全仓裸 `prisma.$transaction` 已清零」，实际**全仓尚有约 13 处裸交互/数组事务经扩展后的 `prisma` 单例未收敛**：
      - 服务层裸交互事务（`prisma.$transaction(async tx=>)`）：`user-transfer.service.ts:224`、`franchise-agreement.service.ts:137`、`class-levels/route.ts:74`、`period-transfer.service.ts:742+786`（后两者即 2E 已注释 defer 的 reseq/repair）；
      - 数组事务（`prisma.$transaction([...])`）：`system-config.service.ts:91`、`cron/release-pending.ts:20`；
      - admin/dev-test 端点：`repair-pending-transfers`、`cleanup-pending-order-classhours`、`backfill-order-status-40`、`migrate-partial-merge-back`、`dev-test-refund-tx-helper`、`dev-test-m2-5-batch4b-teaching-aux`。
    - **为何这是硬阻塞**：`withScopedTxGuard`（阶段 1）的 hook 只「断言+直通」、**绝不开数组事务** → 对裸 `prisma.$transaction` 零副作用，可安全挂；而 `withRlsInjection` 在 **flag-on** 时 hook 会对裸事务内的 `tx.xx` 操作开 `base.$transaction([...])` 偷另一条连接 → 破坏外层事务原子性（spike 场景 13）。flag-off 下两者字节级等价、今天 prod 安全，但**阶段 5 开 flag 时上述 13 处裸事务全部变成原子性炸弹**。
    - **排序修正（关键）**：原 §2 顺序 `阶段 2 → 阶段 2.5 → 阶段 3` 倒置。正确顺序 **`阶段 2 → 阶段 3（收敛全部剩余裸交互/数组事务到 runScopedTx，跨 org/admin 入口包 runWithRlsBypass）→ 阶段 2.5（挂载）`**。阶段 2.5 的真正硬依赖是「**全仓裸交互 + 数组事务清零**」，而不仅是「请求路径单 org 事务收敛」。
    - **已回退**：`prisma.ts` 恢复为 `withScopedTxGuard(prismaTxBase)`；dev-test 端点删 D 段、恢复 C5。dev `verify-rls-phase1` 回到 **20/20** 基线。prod 同步回退部署。
    - **再次启动条件 ✅ 已满足（2026-05-27，阶段 3 完成后）**：`grep -rn '[$]transaction' src/` 确认无任何经扩展 `prisma` 的裸交互/数组事务（仅剩 `prismaTxBase.$transaction` / `runScopedTx` / 工厂内 `base.$transaction` / dev-test 探针 `raw`·`ext.$transaction`）。**阻塞解除，可再次尝试挂载**：把 `prisma.ts` 切 `withRlsInjection(prismaTxBase)` + dev-test 端点恢复 D 段验证。详见 lessons #203、#204。
- **阶段 3 — 剩余裸交互/数组事务收敛 + cron/worker bypass ✅ 已完成（2026-05-27，commit a3398fe）**：
  - **(a) 全仓剩余 13 处裸交互/数组事务收敛到 runScopedTx ✅**（阶段 2.5 挂载的真正硬前提）：
    - **批 3A（服务层 5 交互 + 2 数组）**：
      - user-transfer.executeTransfer：service 内 `prisma.$transaction`→`runScopedTx`；**bypass 在入口 route `/api/users/[id]/transfer` 包 runWithRlsBypass**（覆盖事务前 `scanUserActiveDependencies` 跨 org 扫 lead/order/schedule + 事务 updateMany；route 内 campus_admin 管辖校验仍跑请求级 scoped，仅本调用切 bypass）。
      - franchise-agreement.terminateFranchiseAgreement：同模式，入口 route `/terminate` 包 bypass（HQ 跨域操作另一 org 生命周期 + DataExportJob）。
      - class-levels.handlePut（路由即入口）：tx 处直接 `runWithRlsBypass(()=>runScopedTx(...))`（级别改名级联更新所有 org 的 Class.level 字符串 → 必须 bypass，否则漏改其他 org）。
      - period-transfer.reseqAllTransferredOrderItems + repairOrphanPendingTransfers：service 内 tx→`runScopedTx`；bypass 在入口 route（reseq-transferred-periods / repair-orphan-period-transfers）包 runWithRlsBypass（覆盖顶层跨 org `findMany` + 逐期/逐单 runScopedTx）。
      - **数组事务**（system-config.updateRenewThresholds / cron release-pending）：**确认改写为 `runScopedTx` 顺序 `tx.xx`**（不保留数组形态）——根因：flag-on 时 `withRlsInjection` 的 hook 对数组事务的【每个 op】各开 `base.$transaction([...])` 偷独立连接 → 破坏 batch 原子性，与裸交互事务同等危险，故一律收敛为单 runScopedTx 内顺序 await（原子等价）。system-config 入口 route 包 bypass（全局 system_configs 非单 org）；release-pending 是 cron 无上下文，**在函数体内包 `runWithRlsBypass(()=>runScopedTx(...))`**（否则 flag-on runScopedTx fail-closed）。
    - **批 3B（admin/dev-test 端点 6 处）**：
      - 4 个全 org 一次性迁移（repair-pending-transfers / cleanup-pending-order-classhours / backfill-order-status-40 / migrate-partial-merge-back）：tx→`runScopedTx` + **export 行 `withAuth((req,ctx)=>runWithRlsBypass(()=>handler(req,ctx)))`** 整 handler 包 bypass（顶层 findMany 扫全库 + 逐单 runScopedTx 都要 bypass，且保证 campus_admin 触发也全局）。
      - dev-test-refund-tx-helper：tx 处 `runWithRlsBypass(()=>runScopedTx(...))`（resolveRefundOrgIdInTx 跨 org 解析）。
      - dev-test-m2-5-batch4b-teaching-aux：**仅 tx→`runScopedTx`，绝不包 bypass**——该 case 刻意用受限 aCtx 断言 generateClassHoursForOrder 被 app-layer 守卫拒绝（"无权为该订单生成课时"，拒绝在入口校验时抛出、先于任何 tx 操作），包 bypass 会破坏负向语义。
    - **收敛出口判据已满足**：`grep -rn '[$]transaction' src/` 仅剩 `prismaTxBase.$transaction`（基座 helper）/ `runScopedTx` / `base.$transaction`（withRlsInjection 工厂内部，2.5 才启用）/ `raw`·`ext.$transaction`（dev-test-rls-mechanism 机制探针独立 client）/ prisma-rls.ts:114（JSDoc @example 注释）。**零裸业务 prisma.$transaction**。
    - **共享 helper tx-clean 复核**：reseqOrderItemPeriods / activatePendingTransfers / createDataExportJob(`ctx.tx ?? prisma`，调用方均传 tx) / resolveRefundOrgIdInTx 体内全用 tx，不会触发 runScopedTx 的「事务内全局 prisma」守卫（守卫与 flag 无关、始终在线，是本次唯一运行时风险点，已确认无踩）。
  - **(b) cron/worker bypass 上下文 ✅**：**不逐个改 16 个 job 定义**，改在唯一 choke point `src/lib/jobs/worker.ts` 的 `await handler(...)` 外包一次 `runWithRlsBypass`——覆盖全部 catalog job（含 franchise 系列）+ outbox-worker + /admin/jobs 手动触发（均经 BullMQ `q.add` 入队 → 同一 worker）。cron 本质系统级跨 org，blanket bypass 语义正确。standalone `scripts/*.mjs` 用 ems/ems_prod superuser 直连、DB 层天然绕 RLS policy 且 flag-off 运行，不在运行时 RLS 范围，无需 wrap。
  - **验证**：tsc 0 错 + 本地 build 成功（prebuild cron-catalog 同步校验通过）+ dev `verify-rls-phase1` **20/20**（守卫/工厂机制无回退；B6 证「无上下文 runScopedTx fail-closed」、B7 证「runWithRlsBypass→runScopedTx 跨 org 见全部」正是 3A/3C 用的模式）+ dev `verify-franchise-agreement-crud`（Case10 terminate 成功 status=0+terminatedAt、Case11 重复 terminate 守卫拒——即转换后的 terminateFranchiseAgreement；Case13 设置页 UI tab + cleanup FK 是预存在脚本 teardown 缺口，与 tx 转换无关）+ dev `verify-partial-refund-transfer` 核心断言全绿（period-transfer/refund 的 runScopedTx 路径端到端）。详见 lessons #204。
- **阶段 4 — raw SQL 审计 ✅ 已完成（2026-05-27，commit 6debad4）**：全仓 raw SQL 逐个分类（剔除 RLS 机制自身 + JSDoc），**12 处业务站点全部已被既有上下文覆盖，零生产代码改动需求**。
  - **机制确认**：`$allOperations` hook **同样拦截 `$queryRaw`/`$executeRaw`**——prisma-rls-context.ts:17/209 的「hook 内 raw 必须用 base 闭包否则 `$executeRawUnsafe` 再进 hook 无限递归」即反证 raw 会再进 hook。故非事务 raw 与 model op 走完全相同的自动注入路径（hook 开 `base.$transaction([SET ROLE, set_config, query])`）；tx 内 raw（`tx.$queryRaw`）跑在 `activate*` 已设 role+config 的同连接上。
  - **分类结果**：
    - **Category A（runScopedTx 内 tx.$queryRaw/$executeRaw，跑 scoped 连接）**：`period-transfer-helpers.ts:345`（reseqOrderItemPeriods，order_item_periods 非 RLS 表）、`franchise-agreement.service.ts:141`（terminate 内 SELECT FOR UPDATE，organizations 非 RLS 表 + 入口已包 bypass）、`class-hour-balance.service.ts:499`（client=tx 时）。
    - **Category B（非事务 prisma.$queryRaw，请求路径 hook 自动注入，与手动 orgScope 同源一致）**：`report-exec-balance-sheet.service.ts:51/62`、`report-exec.service.ts:179`、`home-summary.service.ts:253/379/424`（RLS 只按 org 切不按 campus 切 → 跨校区聚合不被腰斩，规避 #172）、`schoolin.service.ts:84/143`（org 边界与 RLS 一致，只破销售个人行级）、`franchise-dashboard.service.ts:178/190`（super_admin→bypass；notifications 非 RLS 表）、`class-hour-balance.service.ts:499`（client=prisma 时）。
    - **cron（worker 单点 bypass 覆盖）**：`monitor-organization-null.ts:30`（bypass 才能看到含 NULL-org 的全部行——正是其目的）、`outbox-worker.ts:25`（看全 org pending）。二者均**仅**经 catalog 由 worker.ts 执行（无其他调用点），已被阶段 3(b) 的 `runWithRlsBypass` 覆盖。
    - **admin 一次性回填（super_admin→bypass）**：`backfill-organization-layer/route.ts` ×10（bypass + fail-open 才能看/改 NULL-org 行）、`dev-test-m2-5-batch4a-teaching/route.ts` ×4（置 org=NULL 负向夹具，仅 dev）。
  - **新增实证（仅 dev-test 验证用例，零业务行为改动）**：dev-test-rls-phase1 加 **D6/D7**——真实 prisma 单例发**非事务 `$queryRaw`**，scope=orgA 自动注入只见 1（D6）/ bypass 见全部 2（D7），把「raw 也走 hook 自动注入」从推理升级为实证。验证：tsc 0 + build ✓ + dev `verify-rls-phase1` **26/26**（原 24 + D6/D7）+ prod 部署（dev-test 端点 prod 403 守卫）+ prod smoke 全绿。详见 lessons #206。
- **阶段 5 — prod 影子模式 🔄 已启动（2026-05-27，commit a83b6e1；14 天观察期出口 2026-06-10）**：prod `ENABLE_RLS=true`。
  - **语义澄清（非纯影子）**：开 flag 后**带 ALS 上下文的请求（withAuth/withMiniAuth）立即按 org 真过滤**——hook 注入 `enforce_rls=true` → policy 第一段 fail-open（`enforce_rls IS DISTINCT FROM 'true'`）对其失效 → 进第二段 org 匹配。fail-open 真正兜底的仅剩「未注入上下文的连接」（漏接 withAuth 的路径 / 直连），阶段 6 才去掉。故本阶段监控核心是①注入正确性②原子性③null-org 黑洞④遗漏上下文连接，而非「policy 影子」。
  - **交付物**：① 请求侧只读埋点【通道 A】`[rls-shadow][ctx-missing]`（with-auth/mini-auth：经过 withAuth 但非 bypass 又无 org → 注入 `__NO_ORG__` 全 0 行）+【通道 C】`[rls-shadow][no-context]`（withRlsInjection hook 的 `!c` 分支：**完全无 ALS 上下文**裸跑、对 RLS 表 model op **+ 所有 raw op**告警 + 节流——捕获**绕过 withAuth 的路径**：微信支付/消息回调、webhook、遗漏包装的 route，这正是阶段 6 deny 后会 0 行挂掉的盲区；均不改鉴权/查询、零 DB 写）② `rls-shadow-audit` cron（每 6h，`0 */6 * * *`）四项 DB 侧巡检【通道 B】：policy/role 健康 + 注入链路端到端冒烟 + null-org 黑洞 + fail-open 兜底；异常推 super_admin（天粒度幂等）③ `docker-compose.dev/prod.yml` 补 `ENABLE_RLS` 环境变量映射（**关键坑：app-claude `environment` 显式列举，无 `env_file`，不补映射则 `--env-file` 的 flag 根本不进容器，prod 开 flag 也失效**）。
    - **【通道 C 由 Codex stop-time review 补】**：原双通道（A 经 withAuth 无 org + B cron DB 巡检）漏掉「绕过 withAuth 的无上下文请求」——它在 hook `!c` 分支走 fail-open 裸跑、跨 org 全可见、阶段 6 deny 即挂，而 A 探测不到（不经 withAuth）、B 看不到瞬时请求态。补 hook 中心点埋点 C 闭合此盲区。
  - **验证**：dev shadow 四项全绿 + phase1 **26/26** + flag-on 全链路全绿（admin bypass 四表 200 + 受限注入 org 隔离 28≥8≥0 + home 跨校区不腰斩；受限用户 org 来自 `userOrgIds ∪ campusOrgIds`，campus 映射兜底，全角色 100% 有 effective org）；prod 部署后 6 容器健康**无 #168 env-wipe**（先拉 VPS env 到本地再加 flag 根治）+ smoke（students?simple 82）+ prod DB 四项巡检全绿（policy **12/12/f** + null-org **0** + fail-open **null** + 注入冒烟真实 org **94=94 match / none=0**）+ cron 注册 redis repeat job。详见 lessons #207。
  - **出口（三通道连续 14 天 0 漏报 → 报告用户批准进阶段 6）**：通道 A `grep '[rls-shadow][ctx-missing]'` 为空；通道 C `grep '[rls-shadow][no-context]'` 为空（命中即有绕过 withAuth 的路径，须逐个包 runWithRlsContext/runWithRlsBypass 后再进阶段 6）；通道 B 无 `rls_shadow_alert` Notification（cron 每 6h 自检 0 异常）。即时回滚：`ENABLE_RLS=false` + 重建 app-claude 秒级关停。
  - **【阶段6前主动审计修复（2026-05-27，commit e57e357，prod 已上线）】**：响应「必须死等 14 天吗」——no-context 风险面有限可枚举（route 入口是有限集合），主动审计 251 个 route：239 经 withAuth/withMiniAuth，12 裸入口中 7 不碰 RLS 表、**5 个碰 RLS 表无上下文** → 阶段6 deny 后会 0 行：`sign/[id]`/`sign/order`（agreement/order/student）、`wechat/mp/callback`（student `updateMany` 静默 0 条）、`wechat/mini/login`/`parent-binduser`（memberUser 关联 join students）。后两者顶层 model 非 RLS → **通道 C + 被动观察双盲**（关联 join 受 RLS 约束，但 hook 只看顶层 model），是「纯被动观察进阶段 6 不安全」的实证。5 处统一包 `runWithRlsBypass`（语义同 cron worker）。dev flag-on：sign 三端点返回数据 + 0 no-context + 巡检/埋点全绿；prod 部署后 5 容器 healthy + curl sign `success` + 0 no-context。**审计 + 修复后阶段 6 的 no-context 风险面被主动清零，不再依赖「等触发」**。无 server actions、middleware 不碰 prisma（额外入口已排查）。详见 lessons #208。
- **阶段 6 — deny-by-default 切换（✅ 2026-05-28 完成，prod 已上线）**：migration `20260527120000_rls_deny_by_default` 去掉 policy 第①段 fail-open（`enforce_rls IS DISTINCT FROM 'true'`），保留「②org 匹配 OR ③bypass」，无上下文连接由全可见翻转为 deny。**三处连带处理**：① flag 依赖反转——deny 后 `ENABLE_RLS` 恒 true（关闭=hook 全裸跑=全挂），回滚靠灌 fail-open SQL（见文末）不靠 flag，compose 默认 `${ENABLE_RLS:-false}`→`:-true` + `.env.development.local` 恒 true；② rls-shadow-audit 巡检④ fail-open→deny 确认 + 巡检②③基准/扫描 bypass 化（deny 后裸查 RLS 表 0 行假绿）；③ hook `!c` 分支保留裸跑+告警（A1 决策，仅注释更新）。**【重大发现】prisma 用 superuser（dev `ems` / prod `ems_prod`，`rolbypassrls=true`）连接 → deny 对「无上下文裸路径」不生效（superuser 绕过 policy）**；隔离真正执行点是 hook 的 `SET LOCAL ROLE ems_app`；deny 对有上下文请求**零行为变化**（hook 总设 `enforce_rls=true`，fail-open 第①段对其本就不通过 → fail-open 与 deny 对有上下文恒等）。**选项 A 收尾（用户拍板）**：接受现状 + 记录限制，无上下文路径靠主动审计清零（commit e57e357）+ 通道 C 告警；根治需 prisma 改非 superuser 连接（独立工作项，prod 单租户 org_count=1 风险面极小）。验证：dev migrate+check-drift 无漂移+tsc 0 错+DB 四断言（failopen 0/nocontext 0/bypass 589/scoped 587）+shadow 5/5+phase1 26/26+flagon 全绿；prod 5 容器 healthy+ENABLE_RLS=true（无 #168）+DB 断言（failopen 0/nocontext 0/bypass 94/scoped 94/不存在 org 0/null-org 0）+phase1-prod smoke 全绿。详见 lessons #209。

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

---

## 5. 阶段 6 回滚预案（deny → fail-open，秒级恢复全可见）
⚠️ **切勿用 `ENABLE_RLS=false` 回滚**——deny policy 下 hook 全裸跑会让所有连接被拒 → 全站 0 行。
回滚 = 恢复 fail-open policy = 重灌 `fix_rls_null_safe` 的 12 条 `DROP+CREATE`（VPS 仓库已有该文件，无需手抄 SQL）：

```bash
# 在 VPS 执行（deploy 已 scp 仓库到 /opt/ems）
docker exec -i postgres-claude psql -U ems_prod -d ems \
  < /opt/ems/prisma/migrations/20260520210200_fix_rls_null_safe/migration.sql
```

执行后 12 policy 恢复第①段 fail-open，无上下文连接重新全可见（有上下文请求行为不变）。然后排查 deny 触发的问题（多为某 service orgId 派生错，或新增了无上下文却查 RLS 表的路径）。修复后重新 `prisma migrate deploy` 应用 `rls_deny_by_default` 即可再次进入 deny。

---

## 阶段 7（2026-05-28）：Prisma 连接改非 superuser ems_app，根治 #209 限制 ✅

**起点**：阶段 6 deny 上线后留下一个【重大限制】（lessons #209）—— dev `ems` / prod `ems_prod` 都是 SUPERUSER+BYPASSRLS，PG 自动绕过所有 policy。deny 对「无上下文裸 superuser 路径」零兜底，靠 commit `e57e357` 主动审计 + 通道 C 应用层告警软兜底。

**核心动作**（用户拍板：方案 A 双 URL 拆分 / 一次性完成 / dev 明文 + prod sops）：
1. migration `20260528120000_ems_app_enable_login`：幂等 `ALTER ROLE ems_app WITH LOGIN` + REVOKE 残留 DDL（**密码不进 Git**）
2. `schema.prisma` 加 `directUrl = env("DIRECT_URL")` — Prisma 6 标准做法
3. `docker-compose.{dev,prod}.yml`：DATABASE_URL 切到 `ems_app:${EMS_APP_DB_PASSWORD}@`，DIRECT_URL 走 superuser
4. `.env` 模板 + `.local` 注入 `EMS_APP_DB_PASSWORD`（dev 明文 ems_app_dev_2026 / prod openssl rand 32 → sops 加密入 Git）
5. `deploy.sh set-ems-app-password` 子命令幂等 `ALTER ROLE ems_app PASSWORD`，密码远端处理不经本地 shell；串入 cmd_migrate / cmd_ssh_deploy（后含 restart app-claude）/ cmd_db_reset
6. 4 个 seed 脚本（seed.ts/seed-prod.ts/seed-prod.cjs/seed-class-levels.ts）+ 53 个 verify 脚本批改 `datasourceUrl: process.env.DIRECT_URL ?? process.env.DATABASE_URL`
7. dev-test-rls-phase1 + dev-test-rls-mechanism 端点 raw 客户端走 DIRECT_URL（保留"裸 superuser 建测试 fixture"语义）
8. `scripts/check-schema-drift.sh` 优先取 DIRECT_URL（shadow DB 需 superuser）
9. **派生 hook 修复**：`prisma-org-extension.ts` 的 `getOrgIdByOrder/Payment/Schedule/Class` 4 个查 RLS 表的 helper，新增 `pickOrgIdRow` 用 array tx（SET LOCAL ROLE + set_config bypass + 真实 query 同 batch）显式绕过 deny；之前 superuser 时代 hook 用闭包 base client 查 RLS 表能直接看到，切 ems_app 后必须 bypass tx
10. hook 4 处 `SET LOCAL ROLE ems_app` 保留作 defense in depth（回滚路径 + 漂移防御）
11. C1/D1 测试用例预期反转：`__runOutsideRlsContextForTest + factory/prisma.x.count` 之前 superuser 直通见全部 2 → 阶段 7 后 deny 见 0（用例本身是 fail-open 时代写的）

**dev 验证全绿（33/33）**：
- `verify-rls-phase1-dev.mjs` 26/26（含 B10/B11 hook bypass 修复 + C1/D1 预期反转）
- `verify-prisma-connection-role-dev.mjs` 7/7
- 核心证据：`docker exec -e PGPASSWORD=ems_app_dev_2026 postgres-claude psql -h 127.0.0.1 -U ems_app -d ems -c "SELECT count(*) FROM students"` → **0 行**；superuser ems 同查 → 589 行
- `npm run db:check-drift` ✅ 完全一致
- 业务通路 `/api/classes?simple=true` 200 + 65 班级

**prod 部署完成（2026-05-28 15:22）**：
- migration deploy ✅；set-ems-app-password ✅（"ALTER ROLE" 输出）
- prod 核心断言：ems_app role `t|f|f`，密码直连 ✅，**11 张 RLS 表无上下文裸查全 0**
- `[rls-shadow-audit] ✅ 四项巡检全绿（policy/role + 注入冒烟 + null-org + deny 生效）`
- `/api/health` 200 / `/login` 200 / 60s 内 0 个 Authentication failed
- **修过一个流程 bug**：app-claude 在 compose up 阶段已用 prisma 连 ems_app（密码还没设/旧）→ BullMQ jobs 持续 Authentication failed。set-ems-app-password 后必须 `docker compose restart app-claude` 让 prisma 用新密码重连。已加入 ssh-deploy 流程

**回滚（秒级）**：`.env.{development,production}.local` 把 DATABASE_URL 切回 DIRECT_URL 同值（superuser）→ `docker compose restart app-claude`。migration 本身幂等无需回滚（ALTER ROLE WITH LOGIN 启用 ems_app 登录对系统无害）。

**与阶段 6 的差异**：阶段 6 deny 切换需要灌 fail-open SQL 回滚（DB DDL 级）；阶段 7 切 role 回滚只需改 env + restart（应用层级）。**设计原则：把回滚开关放在最容易访问的层**。

详细沉淀见 lessons #211（8 条要点）：directUrl 路由 / 密码协议 / 本地构建期 dotenv 注入（Codex stop-time 拦截） / down vs restart / hook defense in depth / 派生 helper bypass tx / 裸入口审计判据升级 / 部署期顺序 bug。
