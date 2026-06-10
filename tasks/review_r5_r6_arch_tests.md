# R5+R6 审查报告 — 架构技术债 + 验证体系（2026-06-09）

---

## R5 架构与技术债

### 一、整体评价：分层清晰，技术债可控

- **service 分层规范**：路由薄（withAuth + parse + 调 service）、业务逻辑全在 service 层、
  `_shared` 抽公共逻辑、`order-price-*` 按职责拆分（builders/helpers/service 三件套）。
- **类型纪律好**：`: any` / `as any` 在 src/services + src/lib 中密度低（多为 RouteContext 的
  受控 eslint-disable），未见大面积逃逸类型系统。
- **金额全整数分**：浮点反模式 0 命中（R2 已验证）。
- **事务原子性有机制保障**：`runScopedTx` + `inScopedTx` 守卫（lessons #195）。

### 二、技术债（非阻塞，记录备查）

#### 🟡 D1：两个超大 service 文件（>1500 行）
- `finance-refund.service.ts` 1689 行 / `finance-payment.service.ts` 1573 行。
- 这两个文件承载了 6 种 refundType + 三出口 + 三支付路径的完整状态机，内聚度高、
  改动频繁（大量 lessons 沉淀在此）。**不建议为拆而拆**（CLAUDE.md：避免过度抽象），
  但可考虑按"退费类型"横切到 `refund/{order,period,classhour,reconcile}.service.ts`
  子模块降低单文件认知负担。低优先。

#### 🟢 D2：循环内查询均为有界事务批处理，无列表 N+1
扫描到 ~20 处"循环体内 await 查询"，逐一核查后**全部是有界批处理**：
- `schedule-attendance` 逐学生扣课时（一次点名 ~30 人，有扣减顺序依赖，事务内必须顺序）
- `finance-refund` 逐期处理（期数有界，退费审批语义要求逐期校验 refundedAt）
- `school-dict` / `user-transfer` 批量导入（一次性运维脚本）
没有"列表接口里 N 条记录各查一次"的经典 N+1。**无需处理**。

#### 🟡 D3：OrderStatusLog 的 fromStatus 多处硬编码字面量
R2 已记。审计日志层面的小瑕疵（fromStatus 写死 10/5，实际可能已变），非资损。
建议统一从实读 `order.status` 取值。低优先。

---

## R6 验证体系

### 一、现状
- 项目用 `verify-*.mjs` 端到端验证脚本体系（dev + prod 双跑），单个特性常 7~33 条断言，
  覆盖 schema 落库 / API 契约 / Playwright UI / 业务不变量。这是**项目的核心质量护城河**，
  lessons #265 还沉淀了"用迁移自身 idmap 做精确断言"的高级模式。

### 二、盲区（本次审查暴露的、verify 体系未覆盖的）

#### 🔴 T1：小程序家长端点越权（R1 P1）无任何 verify 覆盖
现有 verify 脚本验证"家长能看到自己孩子作业"（正向），但**没有反向越权断言**——
"家长传他人 studentId 应被拒"。这正是 P1 漏洞长期未被发现的原因：测试只测了 happy path。
**建议**：修复 P1 时同步加 `verify-mini-homework-authz-*.mjs`，断言：
- 家长 A 传家长 B 的 studentId → 403/空
- 家长传任意 homeworkId 调 submissions → 403
- 教师 A 批改教师 B 班级作业 → 403

#### 🟡 T2：confirmRefund 双算（R2 P2-1）无 verify 覆盖
没有"同一 paymentId 多笔部分退款后 Payment 状态正确"的断言。
**建议**：修复时加"部分退 2 次，totalRefunded 不超额、Payment 不提前置 20"的断言。

#### 🟡 T3：支付回调金额一致性（R2 P3-1）无 verify 覆盖
没有"回调金额 ≠ Payment.price 时拒绝/告警"的断言（因当前根本没校验）。

### 三、通用建议
verify 体系强在"正向业务流"，弱在"反向越权 / 边界拒绝"。
建议确立约定：**凡涉及 ownership / 行级过滤的端点，verify 必须成对写"自己能访问 + 他人被拒"**，
把越权断言纳入标准模板（呼应 lessons #265 的"断言要对准不变量"思想，把"隔离"也当不变量）。

---

## 小结
架构与技术债健康，无阻塞问题。验证体系强但有"反向越权断言"系统性盲区——
这与 R1/R3 发现的越权漏洞同源：**测试只测 happy path，所以越权漏洞逃过了 verify**。
修复越权时必须同步补越权 verify，否则会复发。
