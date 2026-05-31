# Phase 5 交易体系探查报告（只读）

> 脚本：`scripts/migrate-legacy/07_explore_orders.ts`（纯 SELECT，旧库只读账号）
> 日期：2026-05-29

## 0. 数据量（deleted=0 AND tenant_id=1）

| 表 | 行数 | 说明 |
|---|---|---|
| trade_order | 21,947 | 主订单 |
| trade_order_item | 37,707 | 订单项（每单均 1.71 项，最多 9 项） |
| trade_order_agreement | 13,317 | 合同（含 form_data JSON） |
| pay_order | 21,980 | 支付单 |
| pay_order_extension | 23,201 | 支付渠道流水 |
| **pay_refund** | **2** | ⚠️ 仅 2 条，且是 2023 年 demo-order 测试数据（reason="想退钱"，price=1 分） |
| pay_wallet | 15,502 | 钱包余额 |
| pay_wallet_transaction | 8,471 | 钱包流水 |
| pay_app | 13 | 支付应用 |

## 1. 状态机鸿沟（最大差异）

**旧库 trade_order.status 只有 2 个值**：
- `0` = 未支付（3,353 单）
- `10` = 已完成/已支付（18,594 单）

旧库**没有中间态**，靠多个独立列拼出业务状态：
- `pay_status` bit(1)：0 未付 / 1 已付（与 status 几乎同步：未付 3349、已付 18598）
- `refund_status` tinyint：**全部 = 0**（21,947/21,947，无任何订单走过退款）
- `cancel_type` / `cancel_time` / `finish_time`：取消与完成审计

**新系统 status 是单一字段 6 态机**：0 待支付 / 5 已支付待对账 / 10 已对账 / 20 已完成 / 30 已取消 / 40 已退费。

→ **映射建议**：旧 `status=0` → 新 `0`（待支付）；旧 `status=10` → 新 `10`（已对账，跳过 5 这个对账中间态，因为旧数据已是终态）。`cancel_time` 非空 → 新 `30`。`finish_time` 是否区分 20 待定（见决策 C）。

## 2. 拆期鸿沟（最难转换）

- 旧 `trade_order_item.period` = `decimal(8,2)`（如 30.00）是**这次购买的总课时**，`period_type` 是课时类型。
- 旧库**没有"期"的拆分概念**——一个 item 就是"买了 N 课时"，一个数字。
- 新系统 `OrderItemPeriod` 把一个 OrderItem 拆成 1~n 期（对应 `CourseSkuPeriodTemplate.seqNo`），每期独立的 季节/课时/学费/教材/排班/退费。

→ **迁移必须按 Phase 4 已迁移的 SKU 期模板，把旧 item 的总课时"摊"成多期**。依赖关系：`trade_order_item.sku_id` → 新 CourseSku → 其 periodTemplates。这是 Phase 5 的核心算法（见决策 B）。

⚠️ **修正旧 stub 的错误认知**：`trade_order_item` 表**没有 season_tag 列**（旧 `05_orders.ts` stub 里 `i.season_tag` 是臆造的）。季节信息只在 `product_spu.season_tag` 上。期的 season/seasonYear 要从 `spu_id` → 旧 spu 推，再对齐 Phase 4 已建的 season/seasonYear 体系。

## 3. 三路支付映射

`trade_order.pay_channel_code` 分布：

| 旧渠道 | 单数 | 占比 | 新系统对应 |
|---|---|---|---|
| **supervise** | 17,573 | 80% | ❓ 托管/监管支付——映射到？（决策 A） |
| wx_native | 805 | 3.7% | wechat |
| alipay_qr | 211 | 1.0% | alipay |
| mock | 5 | — | 测试数据 |
| null | 3,353 | 15% | 未支付（status=0） |

`pay_order.channel_code` 分布一致（supervise=17528 / wx_native=807 / alipay_qr=210 / mock=12 / null=3423）。

→ **关键决策 A**：`supervise`（托管支付，占 80%）映射到新系统哪条路径？新系统是 offline/wechat/alipay 三路。

## 4. 退款 / 转期：几乎无数据

- `pay_refund` 仅 2 条，且是 2023 年 mock/wx_native demo 测试（1 分钱）。
- `trade_order.refund_status` 全部 = 0。
- 新系统 refundType 1-6 + PeriodTransfer 转期的复杂闭环，**旧库没有对应业务数据**。

→ **结论**：退款/转期迁移**不需要从旧库搬数据**（无数据）。只需保证订单落到正确初始状态，新系统的退费/转期能力对存量订单自然可用。

## 5. 金额口径（已是分，直接映射）

- 全部 int 分，直接映射。`adjust_price` 订单级旧库已是负数（样本 -149400），与新系统 `adjustPrice` 负数减价一致。
- 教材费：旧 `material_price` 单列（订单级 + item 级都有）。新系统按期 `OrderItemPeriod.textbookPaid/textbookOriginalPrice`——需按期摊分。
- 钱包抵扣：item 级 `wallet_discount_price`。
- 优惠：item 级 `discount_price/combination_discount_price/concession_discount_price(券)/code_discount_price(码)/coupon_price`。

## 6. 关联关系（迁移外键）

- `trade_order.pay_order_id` → `pay_order.id`（**直接外键，比 merchant_order_id 反查更可靠**）
- `pay_order.merchant_order_id` = `trade_order.id`（字符串形式，双向可校验）
- `trade_order_item.order_id` → `trade_order.id`
- `trade_order_item.spu_id` → 旧 product_spu（已在 Phase 4 idmap.spu → 合并后 courseId）
- `trade_order_item.sku_id` → 旧 product_sku（Phase 4 idmap.sku → 新 CourseSku，用于取期模板）
- `trade_order_agreement.order_id` + `order_item_id` → 合同挂订单/订单项

## 7. 钱包（数据量大，需决策 D）

- `pay_wallet` 15,502 条 + `pay_wallet_transaction` 8,471 条。
- 新系统是否有 Wallet model？是否纳入本轮迁移？（决策 D）

---

## 决策结果（2026-05-29 用户已拍板）

- **A. supervise 渠道映射** ✅ → 新系统「第三方支付（offline）」下的「全国监管平台」：
  ```
  payMethod    = "offline"
  subChannel   = "national_supervise"
  channelCode  = "offline_national_supervise"
  ```
  旧 17,573 单 supervise 全部按此落 `Payment`。
  > 旁注：新系统另有独立 `SupervisePay` 核对台账表（checkStatus），与 Payment 是两套。迁移主路落 Payment；是否补 SupervisePay 核对记录留到写脚本时定（倾向不补）。
  > wx_native → `payMethod="wechat"`, channelCode 沿用；alipay_qr → `payMethod="alipay"`；mock(5/12 条) 视为测试数据按需丢弃。

- **B. 拆期摊分算法** ✅：旧 item 总课时 `period` → 按 Phase 4 SKU 期模板 `periodHours` 拆。
  - sku_id 命中模板 → 按模板各期 periodHours 落期（首选）
  - sku_id 未命中 / period 与模板总和不符 → **兜底：单期承载全部 + 记审计**

- **C. 旧 status 映射** ✅：旧 `0` → 新 `0`（待支付）；旧 `10` → 新 `10`（已对账）。
  `20`（已完成）留给新系统课时消耗完后自然推进，不在迁移期硬判。
  `cancel_time` 非空 → 新 `30`（已取消）。

- **D. 钱包 → 定金（Deposit）** ✅：旧 `pay_wallet` 映射到新系统 `Deposit`。落点字段：
  `amount`(分) / `status`(1=可用) / `studentId` / `campusId` / `appliedOrderId`。
  剩两个细节留到写脚本时定：
  - **D1**：只迁当前 `balance` 成 1 条 Deposit(status=1)，还是按 `wallet_transaction`(8471 条)逐笔还原？（倾向：只迁当前余额成 1 条，流水不搬）
  - **D2**：`freeze_price`(冻结) 是否迁？（倾向：不迁，只迁可用余额）

- **E. 季节回填** ✅：期的 season/seasonYear —— seasonal SKU 按 spu.season_tag 推具体季节+学年；
  **rolling SKU 期 season=null / seasonYear=null**（沿用 Phase 4「rolling=null」约定，不造假季节）。

## 下一步

Phase 5 探查完成、A~E 决策已定（D 剩 D1/D2 写脚本时定）。
按 c→a→b：当前推进 **(a) 细化前置设置配法**（见 `tasks/sop_campus_migration.md` §5）。
正式 05/06 迁移脚本待 (a) 完成、db-reset 重迁后再写。
