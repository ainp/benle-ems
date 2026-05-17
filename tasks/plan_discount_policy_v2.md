# 优惠政策 v2 规划（2026-05-17）

## 0. 用户对齐结果
| # | 决策点 | 选择 |
|---|---|---|
| A | 续费门槛累计范围 | 同 `CourseCategory` 累计 |
| B | 年报判定 | `CourseSku.isAnnualPlan` 显式标记 |
| C | 历史订单口径 | 已支付未全退（`status ∈ {5,10,20}`） |
| D | 业务类型混合 | 整单只能一种 |
| D' | 续费门槛语义 | OR：rolling≥40 **或** seasonal≥30 任一满足即激活；本次买什么形态都可享 |
| D'' | 业务类型判定 | 系统自动 + sales/campus_admin 可手动覆盖（留审计） |
| E | 续费分档 | 一条"续费优惠"政策 + `DiscountPolicyTier` 子表 |
| F | 现有 7 条政策迁移 | `valueB` 留空 + UI banner 引导补填、全部 `businessType='new'` |
| G | 续费时间窗口 | v1 不限 + 预留 `eligibilityRule.maxMonthsSinceLastOrder` jsonb 字段 |

## 1. 现状痛点
- `DiscountPolicy.value` 单值不支持校区档位差异（standard/discount）
- `scope=1` 硬编码 `period >= 160` 课时门槛 → multi-seasonal 8 期 240 课时也不被识别为"年报"（lessons #103 / #133 已对此打过补丁但是症状级修复）
- 没有续费业务类型 / 续费门槛 / 续费分档减免概念
- 无法在政策列表里区分"招新政策"和"续费政策"，UI 无法按场景过滤

## 2. 数据模型变更（DBA 视角）

### 2.1 `DiscountPolicy` 主表扩字段
```prisma
model DiscountPolicy {
  // 新增
  businessType String  @default("new") @db.VarChar(10)   // new | renew
  valueB       Int?                                       // 优惠档减免金额（分），null=该档不可用
  eligibilityRule Json?                                   // { maxMonthsSinceLastOrder?: int, ... } 预留
  // 重命名（保留 type 列做向后兼容；新代码读 pricingMode）
  // pricingMode = type 的语义映射: 1→fixed_amount, 2→per_season（特殊定价）, 3→tier_by_hours（续费阶梯）
  // 不重命名 type 字段本身，仅扩值域 type ∈ {1,2,3}
  // value 含义保持：type=1 减免金额；type=2 单季定价；type=3 时 value=0（实际值在 tiers 子表）
}
```

### 2.2 新增 `DiscountPolicyTier`（仅 type=3 续费阶梯用）
```prisma
model DiscountPolicyTier {
  id        String @id @default(cuid())
  policyId  String
  priceTier Int                                           // 1=standard 2=discount
  minHours  Int                                           // 含
  maxHours  Int?                                          // null=上不封顶；含
  value     Int                                           // 减免金额（分）
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt
  policy    DiscountPolicy @relation(fields: [policyId], references: [id], onDelete: Cascade)
  @@unique([policyId, priceTier, minHours])
  @@index([policyId])
  @@map("discount_policy_tiers")
}
```

### 2.3 `CourseSku` 新增 `isAnnualPlan`
```prisma
model CourseSku {
  isAnnualPlan Boolean @default(false)  // true=年报（享年报类优惠政策）
}
```

### 2.4 `Order` 新增业务类型 + 覆盖审计
```prisma
model Order {
  businessType         String  @default("new") @db.VarChar(10)  // new | renew
  businessTypeOverride Boolean @default(false)                  // true=销售手动覆盖系统判定
  businessTypeOverrideBy String?                                // 操作人 userId
  businessTypeOverrideAt DateTime?
  businessTypeOverrideReason String? @db.Text                   // 覆盖原因
}
```

### 2.5 `SystemConfig` 新增续费门槛 k-v（若已有 SystemConfig 表则复用，否则新建）
```prisma
model SystemConfig {
  key       String @id @db.VarChar(100)
  value     String @db.Text
  updatedBy String?
  updatedAt DateTime @updatedAt
  @@map("system_configs")
}
// 默认两条:
// renew_threshold_rolling  = "40"
// renew_threshold_seasonal = "30"
```

### 2.6 Migration 顺序
1. `add_discount_policy_v2_columns` — DiscountPolicy 加 businessType/valueB/eligibilityRule
2. `create_discount_policy_tiers` — 子表
3. `add_course_sku_is_annual_plan` — 字段 + 数据回填（参考 4.1）
4. `add_order_business_type` — 4 字段 + 历史订单回填 businessType='new'
5. `create_system_configs_with_renew_thresholds` — 表 + 默认 2 条
6. `seed_renew_policy` — 创建一条 type=3 续费优惠样例（valueB 留空、tiers 留空，引导管理员补填）

## 3. 价格引擎重构（Backend 视角）

### 3.1 资格判定函数（纯函数，可单测）
```ts
// src/services/discount-eligibility.ts
async function isRenewEligible(studentId, courseCategoryId, tx) {
  const [rolling, seasonal, rollingThreshold, seasonalThreshold] = await Promise.all([
    sumPurchasedHours(studentId, courseCategoryId, 'rolling', tx),
    sumPurchasedHours(studentId, courseCategoryId, 'seasonal', tx),
    getConfig('renew_threshold_rolling', 40),
    getConfig('renew_threshold_seasonal', 30),
  ]);
  return {
    eligible: rolling >= rollingThreshold || seasonal >= seasonalThreshold,
    rolling, seasonal, rollingThreshold, seasonalThreshold,
    triggeredBy: rolling >= rollingThreshold ? 'rolling' : seasonal >= seasonalThreshold ? 'seasonal' : null,
  };
}
// sumPurchasedHours 查 OrderItem JOIN Order WHERE order.status IN (5,10,20)
//                          AND course.categoryId = ? AND sku.seasonality = ?
//                          SUM(item.totalPeriodHours) — 注意 totalPeriodHours 字段已存在
```

### 3.2 政策可见性过滤（`getApplicablePolicies`）
```ts
function isPolicyApplicable(policy, ctx) {
  if (policy.status !== 1) return false;
  if (policy.businessType !== ctx.businessType) return false;        // 招新单只看 new、续费单只看 renew
  if (ctx.campus.priceTier === 2 && policy.type === 1 && policy.valueB == null) return false;
  if (ctx.campus.priceTier === 2 && policy.type === 3) {
    const tiers = policy.tiers.filter((t) => t.priceTier === 2);
    if (tiers.length === 0) return false;
  }
  // 年报门槛：type=1 且 scope=1 时仅含 isAnnualPlan SKU 的订单可享（type=2/3 不受 scope=1 限制）
  if (policy.scope === 1 && policy.type === 1) {
    return ctx.items.some((i) => i.sku.isAnnualPlan);
  }
  return true;
}
```

### 3.3 续费阶梯金额选取
```ts
function pickRenewTier(policy, totalHours, priceTier) {
  return policy.tiers
    .filter((t) => t.priceTier === priceTier
                && totalHours >= t.minHours
                && (t.maxHours == null || totalHours <= t.maxHours))
    .sort((a, b) => b.minHours - a.minHours)[0];        // 多档命中取 minHours 最大的
}
```

### 3.4 `applyDiscountPolicies` 改造（`src/services/order-price-helpers.ts`）
- 入口加 `businessType` + `priceTier` 参数
- 旧 `scope === 1 && period >= 160` 过滤改为 `sku.isAnnualPlan === true`
- type=1 减免金额按 priceTier 取 `value` 或 `valueB`
- type=3 走 `pickRenewTier(policy, ctx.totalHours, priceTier).value`
- 复用 lessons #133 的 `distributeDiscountAcrossPeriods`（不动）

## 4. 数据迁移脚本

### 4.1 `isAnnualPlan` 回填（admin API `/api/admin/backfill-sku-annual-plan`）
- 规则：`seasonality='rolling'` 且 `period >= 160` → `isAnnualPlan=true`
- 规则：`seasonality='seasonal'` 且 SKU 期模板 `allowedSeasons` 并集 == `{spring,summer,autumn,winter}` 且总课时 ≥ 120 → `isAnnualPlan=true`
- 输出报告：候选 SKU 列表 + dry-run 模式，由管理员确认后写入

### 4.2 `Order.businessType` 回填
- 全部历史订单 `businessType='new'`、`businessTypeOverride=false`
- 不做"按学生历史回算" — 历史口径与新逻辑不同，回算反而引入数据漂移

### 4.3 现有 7 条政策业务类型回填
- 全部打 `businessType='new'`、`valueB=null`
- UI 顶部红 banner：「{N} 条政策未配置优惠档金额，优惠档校区将无法使用 → 立即去补填」

## 5. UI 改造（Frontend 视角）

### 5.1 优惠政策列表 / 表单（系统设置 → 优惠政策）
- 列表加列「业务类型」「优惠档金额」「续费课时门槛区间」
- 表单顶部 Tab：「招新政策」/「续费政策」（businessType 选择，type=3 仅在续费 Tab 可见）
- 招新表单：name + type(1/2) + valueA + valueB + scope + applyTo + approverType + 描述
- 续费表单：name + type=3（自动）+ tiers 动态行（priceTier × minHours × maxHours × value）
- 列表顶部「续费门槛」配置卡片 — 2 个输入框（rolling/seasonal）+ 保存按钮（super_admin 可改）

### 5.2 下单页（`/orders/create`）
- 选学生 + 选 SKU 后：调 `/api/admin/orders/renew-eligibility?studentId=&courseCategoryId=` 取结果
- 顶部业务类型卡片：
  - `[续费 ✓] 依据: 同类型 rolling 历史已购 80 课时 ≥ 40 门槛`
  - 「切换为招新」按钮 → 弹窗确认 + 必填覆盖原因
- 优惠政策卡片按 `businessType` 过滤（沿用 `discount-policy-card.tsx`）

### 5.3 订单详情页
- 头部加 Badge「招新」/「续费」+ 若 `businessTypeOverride=true` 加感叹号 Tooltip 显示"销售手动覆盖：{原因}（{操作人} @ {时间}）"

## 6. 测试矩阵（dev `scripts/verify-discount-policy-v2-dev.mjs`）
- ✅ 续费资格 OR 语义：rolling=50/seasonal=0 → eligible；rolling=20/seasonal=35 → eligible；rolling=20/seasonal=20 → 不 eligible
- ✅ 续费资格跨形态：rolling 历史 80 课时，本次买 seasonal SKU → 仍享续费政策
- ✅ Category 隔离：戏剧课程历史 80 课时不影响口才课程下单（仍为招新）
- ✅ 年报判定：rolling 160 ✅ / rolling 40 ❌ / seasonal 8 期全季 ✅ / seasonal 单季 ❌
- ✅ 标准档/优惠档金额：政策 valueA=¥1500 / valueB=¥1200，priceTier=1 减 ¥1500、priceTier=2 减 ¥1200
- ✅ valueB=null 在优惠档校区不可见
- ✅ 续费阶梯：tiers=[{40-79,¥200},{80-159,¥500},{160-,¥1000}]，订单 60 课时取¥200，160 课时取¥1000
- ✅ 业务类型覆盖：sales 覆盖 → 写入 businessTypeOverride* 4 字段 + 审计日志
- ✅ 整单业务类型互斥：招新单不能选续费政策、续费单不能选招新政策

## 7. 任务清单（用户批准后再创建 TaskCreate #2~#N）
- [ ] #1 [本规划文档] 用户审批通过 ← 当前
- [ ] #2 schema 6 个 migration（顺序如 2.6 节）
- [ ] #3 services/discount-eligibility.ts（资格判定 + sumPurchasedHours + getConfig）
- [ ] #4 services/order-price-helpers.ts 改造（applyDiscountPolicies 加 businessType / priceTier 参数）
- [ ] #5 services/policy.service.ts CRUD 改造（支持 tiers 子表 + businessType）
- [ ] #6 services/order.service.ts 改造（createOrder 入口判定 businessType + 写入字段）
- [ ] #7 API 路由：renew-eligibility / business-type-override / system-config（续费门槛）
- [ ] #8 admin API：backfill-sku-annual-plan / backfill-order-business-type
- [ ] #9 UI：discount-policy 列表+表单（招新/续费 Tab + tiers 动态行 + 优惠档 banner）
- [ ] #10 UI：下单页 业务类型卡片 + 覆盖弹窗 + 订单详情 Badge
- [ ] #11 dev verify 脚本 9 项断言全绿
- [ ] #12 prod ssh-deploy + Playwright 真实场景验证 + lessons 沉淀

## 8. 不做的事
- ❌ 不做"按校区白名单精确控制政策" — 当前 priceTier + applyTo + scope 已够用
- ❌ 不动 lessons #133 的 `distributeDiscountAcrossPeriods`（学费/教材分摊逻辑稳定）
- ❌ 不动 OrderApproval / `Refund(refundType=5)` 等审批流（仅政策可见性逻辑变化）
- ❌ 不引入"百分比折扣"（v1 仅固定金额，避免与现有 type=1/2/3 语义冲突）
- ❌ 不做"优惠叠加规则引擎"（保持现有"多政策可同时勾选、按 sort 顺序依次减免"逻辑）

## 9. 风险与缓解
| 风险 | 缓解 |
|---|---|
| 历史订单都打 'new' 后续费政策上线第一周冷启动 | 政策可由 super_admin 在系统设置一键"刷新所有客户业务类型"（异步任务），刷出真实续费客户名单 |
| sales 滥用业务类型覆盖 | 覆盖需填原因 ≥10 字 + 审计日志 + super_admin 可周报检视 |
| 续费阶梯配置错误导致价格穿透 | tiers 子表 unique([policyId, priceTier, minHours]) + UI 重叠区间校验 + service 入口断言 value > 0 |
| isAnnualPlan 字段需要新生录入时不漏 | 商品 SKU 表单加 checkbox + 默认 false，回填脚本一次性扫存量 |
| 优惠档校区找不到可用政策 | UI 顶部红 banner 引导补填 + 政策表单"可见预览"提示「当前 SKU+学生组合命中 X 条政策」 |
