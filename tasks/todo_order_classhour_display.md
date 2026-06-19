# TODO：订单详情「课时账户」显示按账户池口径（Option A1）

> 触发（2026-06-18 用户）：方恩瞳 o202606021425511 等 rolling/已激活迁移单，订单页课时账户显示 0/0。
> 已只读查实根因：旧系统对年课在排班激活时把课时挪到 `order_id=NULL` 的游离钱包、清零订单绑定钱包；
> 迁移忠实复制 → 订单绑定的是 0/0 占位，真实课时在 orderId=NULL 的游离钱包（但**已正确归入正规/假期账户**）。
> 全局 6116 条游离钱包 / 263,982 课时；靠 orderId 重连覆盖率仅个位数（源数据缺失，不可还原）。
> 用户拍板：**A1 只修订单详情显示**（选班/排课已账户池化、不受影响；退费/转期隐患本期不动）。

## 已查清（影响面只读勘查）
- ① 订单详情显示：`getOrderDetail` 返回 `order.classHours`（orderId 关系）→ 前端 `ClassHourAccountGroups` 按 accountType 分组。**唯一离群点**。
- ② 选班/排课/扣课时/自动退班：已按 `(studentId, rootCategoryId, accountType)` 账户池（schedule-attendance.ts:63 / class-hour-balance.ts:143）。**不受影响，是 A1 的范式来源**。
- ③ 退费 refundType=2/3：按 `orderItemId`（finance-refund.ts:1167/1229）。④ 转期补差：按 `orderItemId`（period-transfer-helpers.ts:286）。**同根隐患，本期不动**。

## 显示语义（待用户定，见 AskUserQuestion）
- 变体1（推荐）：本单购买课时（OrderItemPeriod 精确、订单专属）为主 + 该生账户池余额为辅。避免「同品类多订单各显示同一池总额」的过度归属混淆（续费学生常见）。
- 变体2：直接把账户卡数字换成账户池余额。简单但多订单同账户会各显示池总额。

## 显示语义：用户拍板【变体1】本单购买 + 该生账户池余额。

## 实施清单 ✅ 全部完成（2026-06-18，dev）
- [x] **锚点改挂订单项**（非订单绑定 ClassHour）——只读量化发现印象城「显示0」单 **67.6% 连 0/0 占位都没有**，靠 order.classHours 锚点会漏 2/3。改按 OrderItem→course→root + OrderItemPeriod.season 推 (rootCategoryId, accountType)。
- [x] `getOrderById`（order-query.service.ts）：items include 加 `course.category.parentId`；新增 `accountPools`——双账户范围（getDualAccountRootCategoryIds）的每个 (rootCategoryId, accountType) 算「本单购买」(未退期 periodHours 之和) + aggregate 该生账户池 period/periodRemains/tuitionRemains。范围外保留 order.classHours 逐条。
- [x] `ClassHourAccountGroups`（OrderClassHours.tsx）：双账户组按变体1（徽标 + 本单购买 + 账户池余额）；范围外 accountType=null 逐条不变。
- [x] page.tsx 两处传 accountPools + 空态条件改 `accountPools.length>0 || classHours.length>0`。
- [x] OrderDetail 类型（order-detail-types.ts）补 accountPools。
- [x] tsc 0 错。
- [x] dev 数据级验证 `_explore/verify_order_classhour_display.mjs` 6/0：方恩瞳 本单40/池40/剩38；龙维燊 40/40/40；薛弈新 正规(本单60/池144/剩66)+假期(本单30/池60/剩60)；范围外单 pools空+legacy逐条。
- [x] dev 真实 UI 验证 `verify-order-classhour-display-dev.mjs` 6/0（容器重 build 后）：方恩瞳订单页显示「正规课·本单购买40·剩38/40」，0/0 消失；龙维燊「本单40·剩40/40」。
- [x] 未动 schema / ②③④ 逻辑 / 任何 ClassHour 数据（纯显示层）。
- [x] **Codex stop-review 修复**：accountPools 的 ClassHour aggregate 加 `withOrgScope({...}, orgScope)`（原裸 prisma 漏 org 作用域，加盟 RLS 下跨 org 课时隐患）。tsc 0 + 重 build + UI 复验 6/0（admin orgScopeAll 直通、数值不变）。

## ✅ prod 已上线（2026-06-19，deploy.sh prod ssh-deploy）
- 部署成功（🎉 部署完成 + 复合健康门禁通过 + migrate deploy no-op 77=77 + seed 幂等全跳过）。
- prod UI 验证 `BASE=https://ems.ben-le.cn verify-order-classhour-display-dev.mjs` **6/0**：方恩瞳 prod 订单页显示「正规课·本单购买40·剩38/40」，0/0 消失；龙维燊「40·剩40/40」。
- 6 容器全 healthy；prod .env.production.local 全程未被覆盖（lessons #168 加固生效）。
- 注：本次同时部署了 businessType 重构（behavior-neutral 常量抽取）+ 迁移工具(05x/migrate-all，inert)，均随工作区一起进镜像，无功能影响。

## 边界与不做
- 不动退费/转期（③④）—— 同根隐患，若需一并修走 A2，另立项。
- 不重连游离钱包（覆盖率不足，源数据缺失）。
- 不改迁移工具（本问题非迁移缺陷，是旧系统订单↔钱包关联缺失的忠实复制）。
</content>
