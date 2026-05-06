# 订单操作与维护手册

> **版本：** v1.1（对应代码 Phase 2 灰度上线，2026-05-06）
> **适用对象：** 本乐戏剧教育所有涉及订单操作的人员（销售/前台/校管/财务/超管/运维）
> **特别强调：** 取消订单对**钱**和**各类实体**的具体走向、对各角色的影响、Phase 2 灰度运维 SOP

---

## 目录
- [一、订单全生命周期总览](#一订单全生命周期总览)
  - [1.1 订单状态机](#11-订单状态机)
  - [1.2 涉及的核心实体](#12-涉及的核心实体)
  - [1.3 角色权限矩阵](#13-角色权限矩阵)
- [二、⭐ 取消订单完整指南（重点）](#二-取消订单完整指南重点)
  - [2.1 何时能取消](#21-何时能取消)
  - [2.2 取消原因 8 项及其约束](#22-取消原因-8-项及其约束)
  - [2.3 取消后对各实体的影响（实体走向地图）](#23-取消后对各实体的影响实体走向地图)
  - [2.4 ⭐ 钱的具体走向（最关键）](#24--钱的具体走向最关键)
  - [2.5 审计记录解读](#25-审计记录解读)
- [三、退款 vs 取消（必懂的边界概念）](#三退款-vs-取消必懂的边界概念)
- [四、各角色操作 SOP](#四各角色操作-sop)
  - [4.1 销售（sales）/ 前台（receptionist）](#41-销售sales-前台receptionist)
  - [4.2 校区管理员（campus_admin）](#42-校区管理员campus_admin)
  - [4.3 财务（finance）](#43-财务finance)
  - [4.4 超级管理员（super_admin）](#44-超级管理员super_admin)
  - [4.5 教师（teacher）](#45-教师teacher)
- [五、常见问题排查](#五常见问题排查)
- [六、SQL 速查（DBA / 财务对账用）](#六sql-速查dba--财务对账用)
- [七、Phase 2 已上线能力速览](#七phase-2-已上线能力速览2026-05-06-起)
- [八、Phase 2 灰度运维 SOP](#八phase-2-灰度运维-sop)
  - [8.1 每日健康检查](#81-每日健康检查必做1-分钟)
  - [8.2 全量上线 SOP](#82-全量上线-sop灰度跑稳-3-天后)
  - [8.3 三层回滚预案](#83-三层回滚预案)
  - [8.4 Cron worker 异常排查](#84-cron-worker-异常排查)
  - [8.5 微信通知模板配置维护](#85-微信通知模板配置维护)

---

## 一、订单全生命周期总览

### 1.1 订单状态机

`Order.status` 取值表：
| 值 | 中文 | 业务含义 | 可执行动作 |
|---|---|---|---|
| **0** | 待支付 | 订单已创建，等待客户付款 | 取消、确认支付、编辑、提交凭证 |
| **10** | 已支付 | 客户付款成功，资金已到账，课时已生成 | **不能直接取消**（必须走退款）|
| **20** | 已完成 | 订单履约完毕（消课用尽 / 业务关闭）| 仅查看 |
| **30** | 已取消 | 订单作废，副作用已释放 | 仅查看（Phase 2 后支持 15 分钟内撤销）|

`Order.approvalStatus`（审批状态，独立维度）：
| 值 | 中文 | 含义 |
|---|---|---|
| 0 | 不需审批 | 订单金额/优惠未触发审批阈值 |
| 1 | **待审批** | 此时**禁止取消**，必须先等审批结果 |
| 2 | 已通过 | 可正常进入支付/取消流程 |
| 3 | 审批拒绝 | 销售可"编辑重提交"或"取消订单" |

状态扭转图：
```
        创建订单
          ↓
     status=0 (待支付)
          ├──→ 付款成功 ──→ status=10 (已支付) ──→ 履约完毕 ──→ status=20 (已完成)
          │                       │
          │                       └──→ 申请退款 ──→ Refund 流程（不改 status，独立审计）
          │
          ├──→ 用户/销售取消 ──→ status=30 (已取消)
          │       含原因码 + 备注 + 操作人 + 副作用快照
          │
          └──→ 24h 未支付 ──→ 系统自动取消（Phase 2）→ status=30
                              cancelReasonCode=payment_timeout
```

### 1.2 涉及的核心实体

| 实体 | 表名 | 与订单关系 | 取消订单时是否动 |
|---|---|---|---|
| **Order**（订单） | `orders` | 主体 | ✅ 状态扭转 + 审计字段 |
| **OrderItem**（订单项）| `order_items` | 1:N | ❌ 不动（保留作历史）|
| **OrderItemPeriod**（按期教材/学费）| `order_item_periods` | 1:N | ❌ 不动 |
| **Payment**（支付凭证） | `payments` | 1:1 | ✅ 待支付的 status=0→30 |
| **Coupon**（优惠券）| `coupons` | N:1 | ✅ 释放回学生钱包（status→1）|
| **PromotionCode**（优惠码）| `promotion_codes` | N:1 | ✅ 释放回码池（status→1）|
| **Deposit**（定金）| `deposits` | 1:N | ⚠️ **仅还原状态，钱不退** |
| **OrderApproval**（审批单）| `order_approvals` | 1:1 | ❌ 不动（待审批中禁止取消）|
| **Agreement**（合同）| `agreements` | 1:N | ❌ 不动（已签合同保留作存档）|
| **ClassHour**（课时账户）| `class_hours` | 1:N | ❌ 不动（仅已支付订单才有课时）|
| **Refund**（退款单）| `refunds` | N:1 via Payment | ❌ 不动（独立流程）|
| **OrderStatusLog**（审计日志）| `order_status_logs` | 1:N | ✅ 必写一条（含 metadata 快照）|

### 1.3 角色权限矩阵

| 操作 | super_admin | campus_admin | sales | receptionist | finance | teacher |
|---|---|---|---|---|---|---|
| 创建订单 | ✅ 全校区 | ✅ 本校区 | ✅ 自己的客户 | ✅ 本校区 | ❌ | ❌ |
| 查看订单 | ✅ 全部 | ✅ 本校区 | ✅ 自己的 | ✅ 本校区 | ✅ 本校区只读 | ❌ |
| 编辑订单 | ✅ | ✅ 本校区 | ✅ 自己的 | ✅ 本校区 | ❌ | ❌ |
| **取消订单** | ✅ 全部 | ✅ 本校区 | ✅ 自己的 | ✅ 本校区 | ❌ | ❌ |
| 审批订单 | ✅ | ✅ 本校区 | ❌ | ❌ | ❌ | ❌ |
| 凭证审核 | ✅ | ❌ | ❌ | ❌ | ✅ 本校区 | ❌ |
| 退款审批 | ✅ | ✅ 本校区 | ❌ | ❌ | ✅ 本校区 | ❌ |
| **使用「运营作废」原因** | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |

---

## 二、⭐ 取消订单完整指南（重点）

### 2.1 何时能取消

✅ **能取消的情况**：
- `order.status === 0`（待支付）
- 且 `order.approvalStatus !== 1`（不是"待审批中"）
- 角色拥有 `orders:write` 权限

❌ **不能取消的情况**：
| 拦截条件 | 错误提示 | 解决路径 |
|---|---|---|
| `order.status === 10`（已支付）| "已支付订单不能直接取消，请走退款流程" | 走退款审批流（详见 §3）|
| `order.status === 20`（已完成）| 同上（属于"已支付"链路）| 同上 |
| `order.status === 30`（已取消）| "订单已取消，请勿重复操作" | 无需再操作 |
| `order.approvalStatus === 1`（待审批）| "订单待审批中，请等待审批完成后再操作" | 等审批 → 再取消或编辑重提交 |

### 2.2 取消原因 8 项及其约束

| code | 中文 label | 谁可选 | 备注最少字数 | Badge 颜色 |
|---|---|---|---|---|
| `customer_request` | 客户主动放弃 | 所有 orders:write 角色 | 2 字 | 灰（客户类）|
| `course_mismatch` | 课程不合适 | 所有 orders:write 角色 | 2 字 | 灰（客户类）|
| `price_objection` | 价格异议 | 所有 orders:write 角色 | 2 字 | 灰（客户类）|
| `duplicate` | 重复下单 | 所有 orders:write 角色 | 2 字 | 灰（客户类）|
| `payment_timeout` | 支付超时 | **仅系统**（Phase 2 cron 自动写入）| - | 蓝（系统类）|
| `approval_rejected` | 审批未通过 | **仅系统**（审批流自动回写）| - | 蓝（系统类）|
| `operational_void` | **运营作废** | **仅 super_admin / campus_admin** | **≥10 字**（强制详细说明）| 橙（警示）|
| `other` | 其他 | 所有 orders:write 角色 | **≥10 字**（强制详细说明）| 灰（客户类）|

**校验顺序**（前后端双重）：
1. **前端 Dialog**：`getVisibleReasonsForRoles(roles)` 过滤 RadioGroup 选项
2. **前端 Zod**：`cancelOrderSchema.superRefine` 按 reasonCode 校验备注字数
3. **后端 API**：`isReasonAllowedForRoles(reasonCode, ctx.roles)` 兜底（即使绕过前端也拦死）

### 2.3 取消后对各实体的影响（实体走向地图）

下面是订单 status=0 → 30 时**每个相关实体**的走向：

#### 🟢 Coupon（优惠券）
```
取消前：status=2（已使用）, orderId=订单A, dealTime=YYYY-MM-DD
   ↓
取消后：status=1（待使用）, orderId=null, dealTime=null
```
- **学生体验**：优惠券**回到我的钱包**，可下次再用
- **金额影响**：**无真钱往来**，只是权益归还
- **可见性**：取消后立即在学生小程序"我的优惠券"列表里重新出现

#### 🟢 PromotionCode（优惠码）
```
取消前：status=2, orderId=订单A, studentId=学生X, dealTime=YYYY-MM-DD
   ↓
取消后：status=1, orderId=null, studentId=null, dealTime=null
```
- 释放回码池，**任何符合条件的人**都可以再用（包括原学生）
- 业务注意：如果是限量码，可能在取消的瞬间被他人抢走

#### 🟡 Deposit（定金）⚠️ **关键，最容易踩坑**
```
取消前：status=2（已抵扣）, appliedOrderId=订单A, appliedAt=YYYY-MM-DD
   ↓
取消后：status=1（可用）, appliedOrderId=null, appliedAt=null
```
- **学生定金账户**：余额回到"可用"状态，**可下次抵扣到新订单**
- **现金流向**：**钱仍在公司账户，没有退到学生银行卡** ❌❌❌
- **业务后果**：客户取消订单后**定金不会自动退现**
- 如需现金退款 → **必须**到学生详情页"定金 tab" → 申请退款 → 财务审批 → 走 Refund 流程

> 💡 **取消订单时如果释放了定金，前端会显示橙色警告框 + 8 秒 toast 提示，明确告知用户"定金留在系统作可用余额，要退现请走单独流程"。**

#### 🟢 Payment（待支付的支付单）
```
取消前：status=0（待支付）, payMethod=wechat/alipay/offline, ...
   ↓
取消后：status=30（已关闭）, 其他字段冻结作审计
```
- 微信/支付宝二维码作废，扫码也付不进来
- 线下凭证作废（不算"已退款"，区别于 status=20）
- **不删除记录**：完整保留 channelOrderNo / proofImages 等字段供审计

#### 🟢 Order（订单本身）
```
取消前：status=0
   ↓
取消后：
  status=30,
  cancelledAt=now(),
  cancelReasonCode=（8 项之一）,
  cancelReason=（操作员填写的备注）,
  cancelledById=（操作员 userId；系统自动取消时为 null）
```

#### ⚪ OrderItem / OrderItemPeriod / Agreement / ClassHour
**完全不动** — 保留作历史快照。已取消订单的合同 PDF 仍可下载查看。

#### ⚪ OrderApproval（审批单）
**Phase 1 不动** —— 实际上 cancelOrder 入口已拦住"待审批中"的订单，所以走到这里 OrderApproval 要么不存在，要么 status 已经是 2/3。

#### ✅ OrderStatusLog（审计日志）⭐ **必写一条**
```sql
{
  orderId: '订单A',
  fromStatus: 0,
  toStatus: 30,
  reasonCode: 'customer_request',
  reason: '学生家长说改主意了',
  operatorId: 'usr_xxxxx',  -- 系统自动取消时为 null
  metadata: {
    -- ID 列表
    releasedCouponIds: ['coupon_aaa', 'coupon_bbb'],
    releasedPromotionCodeIds: [],
    releasedDepositIds: ['deposit_ccc'],
    closedPaymentIds: ['pay_ddd'],
    -- 金额聚合（分）
    releasedCouponAmount: 5000,        -- ¥50.00
    releasedPromotionCodeAmount: 0,
    releasedDepositAmount: 100000,     -- ¥1000.00
    closedPaymentAmount: 358000,       -- ¥3580.00
  },
  createdAt: now()
}
```
**审计写入失败 = 整事务回滚** —— 永远不会出现"订单取消了但日志丢失"的情况。

### 2.4 ⭐ 钱的具体走向（最关键）

下面分**真钱场景**和**虚拟权益场景**详细说明。

#### 场景 A：纯虚拟权益（最常见）
学生用了 1 张 ¥50 优惠券 + 输了 1 个 ¥30 优惠码 → 下单 ¥1000 → 实付 ¥920 待支付 → 取消订单：

| 实体 | 取消前 | 取消后 | 钱去哪了 |
|---|---|---|---|
| Coupon ¥50 | 已使用 | 可用 | 还给学生钱包，**下次可再用** |
| PromotionCode ¥30 | 已使用 | 可用 | 释放码池 |
| Payment ¥920 | 待支付 status=0 | 已关闭 status=30 | **从未到账，无资金往来** |

**结论**：取消订单**完全没有真钱流动**，纯权益还原。

#### 场景 B：用了定金（⚠️ 易踩坑）
学生交了 ¥1000 定金 → 抵扣到订单 → 实付差额 ¥4000 待支付 → 取消订单：

| 实体 | 取消前 | 取消后 | 钱去哪了 |
|---|---|---|---|
| Deposit ¥1000 | 已抵扣 | 可用 | **钱留在系统**，学生定金账户余额回到 ¥1000 |
| Payment ¥4000 | 待支付 status=0 | 已关闭 status=30 | 从未到账，无资金往来 |

**关键**：
- 学生**钱包视角**：定金 ¥1000 仍在
- 学生**银行卡视角**：**没收到任何退款**
- 业务/客服**必须明确告知**：要退现金需要走"申请定金退款" → 财务审批 → 走 Refund 流程

#### 场景 C：已支付订单（取消按钮被拦死）
学生已付 ¥5000 → 想取消：

```
点击"取消订单"
  ↓
后端校验：order.status === 10
  ↓
返回错误：「已支付订单不能直接取消，请走退款流程」
  ↓
正确路径：
  ① 销售/前台 → 学生详情页 → 课时账户 / 定金 → 申请退款
  ② 财务/校管 → 审批退款单
  ③ Refund.status: 0=记账中 → 10=已打款（Phase 2 接 SDK 后才真打款）
  ④ Payment.status: 10 → 20=已退款
```

#### 场景 D：当前项目特殊说明 ⚠️
- **walletPrice 字段**：Order 表上有这个字段，但**全仓没有任何 wallet 创建/扣减/还原代码**，是占位的 dead code。当前 walletPrice 永远是 0。
- **Refund 真打款未接入**：审批通过后 Refund.status=0（仅记账），**钱并未真退到客户银行卡**。需要财务**手动**线下打款给客户后，再到系统里把 Refund.status 标记为 10。详见 `tasks/todo.md` "TODO：线上退款接入"。

### 2.5 审计记录解读

详情页"取消记录"卡片展示：

```
┌─────────────────────────────────────────────────┐
│ ❌ 取消记录                                      │
│                                                  │
│ [客户主动放弃]  ·  张三（销售）  ·  2026-05-05 14:30 │
│                                                  │
│ 「学生家长说要换其他机构对比一下」                  │
│                                                  │
│ ⚠️ 释放了 ¥1000.00 定金回到学生账户（仍留在系统作  │
│    可用余额）。如需现金退款到银行卡，请到学生详情页 │
│    「定金」tab 单独发起退款审批。                   │
│                                                  │
│ ▼ 展开副作用快照                                  │
│   关闭的支付单（1 张，¥4000.00）：pay_xxxxxx        │
│   还原的定金（1 笔，¥1000.00）：deposit_xxxxxx       │
└─────────────────────────────────────────────────┘
```

颜色编码：
- **客户类**（灰色 Badge）：customer_request / course_mismatch / price_objection / duplicate / other
- **系统类**（蓝色 Badge）：payment_timeout / approval_rejected
- **运营作废**（橙色 Badge）：operational_void

---

## 三、退款 vs 取消（必懂的边界概念）

| 维度 | 取消订单（Cancel） | 退款（Refund） |
|---|---|---|
| 触发条件 | `status=0` 待支付 | `status=10` 已支付 |
| 是否动真钱 | ❌ 完全不动 | ✅ 涉及真实资金退还 |
| 审批流 | 不需审批 | 需要审批（除快速退款外）|
| 是否可逆 | Phase 2 后 15 分钟内可撤销 | 走资金路径，不可逆 |
| 涉及实体 | Coupon/PromotionCode/Deposit/Payment | Refund 表 + Ledger 课时扣减 + Payment.status=20 |
| 操作入口 | 订单列表/详情页"取消订单"按钮 | 学生详情页课时/定金 tab "申请退款" |
| 完成时间 | 立即 | 审批 + 第三方退款 API（Phase 2） |

**最容易混淆的两个口径**：

🔥 "客户说要取消订单" — 必须先问清楚：
- "您是想**还没付钱就取消**吗？" → 走 §2 取消流程
- "您是想**把已经付的钱退回来**吗？" → 走退款流程

🔥 "订单显示已取消，但客户说没收到退款" — 几种可能：
- 客户当时**没付过钱**（status=0 时取消）→ 本来就没钱可退，问题不存在
- 客户付过定金，定金被释放回账户 → 钱在系统里，需走单独退款
- 客户付过订单全款 → 订单根本走不到 cancel，应该是有 Refund 单在审批中或卡住

---

## 四、各角色操作 SOP

### 4.1 销售（sales）/ 前台（receptionist）

**日常职责**：
- 创建订单（自己/本校区客户）
- 协助客户完成支付
- 处理客户反悔取消（status=0 时）
- 申请退款（status=10 时，转交财务/校管审批）

**取消订单 SOP**：
1. 进入订单列表 → 找到 status=0 的目标订单
2. 点击右侧"取消订单"按钮（红色 X 图标）
3. 弹出 Dialog：
   - 选取消原因（5 选 1：客户主动放弃 / 课程不合适 / 价格异议 / 重复下单 / 其他）
   - 填写具体备注（前 4 项 ≥2 字，"其他" ≥10 字）
   - 输入 `CANCEL` 大写字母确认
   - 点"确认取消"
4. **看 toast 提示**：
   - 普通取消 → "订单 OXX 已取消"
   - 释放定金 → "订单 OXX 已取消，释放 ¥X 定金到学生账户"（橙色，8 秒）
5. **如果释放了定金**且客户要现金退款 → 提示客户：到学生详情页"定金 tab"申请退款（不是订单层面）

**误操作怎么办**：
- ⏳ Phase 2 上线后：取消后 15 分钟内 toast 显示"撤销"按钮，点一下即可恢复
- 当前（Phase 1.5）：误取消后只能**联系校管/超管，让他们用"运营作废"取消该订单 + 重新创建一个相同订单**

**禁忌**：
- ❌ 不要选"运营作废"原因（系统会拒绝，因为权限不够）
- ❌ "其他"原因下不要敷衍写"取消"两字（强制 ≥10 字，写不够提交不了）
- ❌ 不要试图"删除"订单（订单永远不删除，只能取消）

### 4.2 校区管理员（campus_admin）

**额外职责**（在销售/前台之上）：
- 审批本校区订单
- 跨销售管理订单（其他销售忙不过来时代为操作）
- **使用「运营作废」原因**修复脏数据

**「运营作废」使用场景**（**仅限以下情况**）：
- 销售测试时手滑创建了真订单
- 价格录入错误，需要作废重建
- 客户实际未到店但系统里录入了订单
- 旧数据迁移产生的孤儿订单
- 误关联了错误学生

**「运营作废」使用规范**：
1. 选 reasonCode = "运营作废"
2. **备注必须 ≥10 字**且**详细说明**：
   - ❌ 反例："数据错误"（太笼统）
   - ✅ 正例："销售在演示系统时误创，客户实际未到店，需作废"
   - ✅ 正例："SKU 价格写成 ¥3580 应为 ¥3850，本单作废后重新下单"
3. 输 `CANCEL` 确认提交
4. **后续动作**：如果该取消是为了重建订单，请**立即重新创建**正确的订单，避免漏单

**审批 SOP**：
- 通知中心 / 订单列表过滤 approvalStatus=1
- 进订单详情查看 → 通过 / 拒绝
- 拒绝时务必写清审批意见（销售依据此意见编辑重提交）

### 4.3 财务（finance）

**核心职责**：
- 凭证审核（线下支付提交的 proofImages）
- 退款审批（Refund 单）
- 财务报表对账

**关键报表口径** ⭐：

```sql
-- 月度收入（已支付订单总额）
SELECT SUM(payPrice) FROM orders WHERE status = 10
  AND payTime BETWEEN '月初' AND '月末';

-- 月度退款（曾收过钱后退的）
SELECT SUM(refundPrice) FROM refunds WHERE status = 10  -- 已打款
  AND approvedAt BETWEEN '月初' AND '月末';

-- 月度取消单（无资金往来）
SELECT COUNT(*) FROM orders WHERE status = 30
  AND cancelledAt BETWEEN '月初' AND '月末';

-- 取消单释放金额聚合（仅审计用，不进收入/退款口径）
SELECT
  SUM((metadata->>'closedPaymentAmount')::int)        AS 关闭支付单总额,
  SUM((metadata->>'releasedDepositAmount')::int)      AS 释放定金总额,
  SUM((metadata->>'releasedCouponAmount')::int)       AS 释放优惠券总额
FROM order_status_logs
WHERE toStatus = 30
  AND createdAt BETWEEN '月初' AND '月末';
```

⚠️ **绝对不能混淆的口径**：
- `Payment.status = 20`（已退款）= 真退款金额
- `Payment.status = 30`（已关闭）= **不是退款**，是订单取消时关闭的支付单，**不进退款统计**
- 历史脏数据检查：
  ```sql
  -- 检查是否有"已关闭但被误算成已退款"的支付单
  SELECT count(*) FROM payments
   WHERE status = 20
     AND id NOT IN (SELECT paymentId FROM refunds WHERE paymentId IS NOT NULL);
  -- 结果应该 = 0（Phase 1 部署后立即查一次）
  ```

**退款审批注意**：
- 当前 Refund 真打款 SDK **未接入**，审批通过后仅 status=0（记账）
- 财务必须**手动线下转账给客户**，再回系统把 Refund.status=10
- Phase 2 接入后会自动调微信/支付宝退款 API

### 4.4 超级管理员（super_admin）

**全局权限**，覆盖以上所有角色。

**特有职责**：
- 跨校区数据修复（可用「运营作废」处理任何校区订单）
- 审计日志全表查询
- 异常排查（取消量异常、Outbox 死信队列等）

**审计查询模板** —— 当客户投诉"我没说要取消啊"时：

```sql
SELECT
  o.no AS 订单号,
  s.name AS 学生,
  c.name AS 校区,
  osl.fromStatus AS 取消前状态,
  osl.reasonCode AS 原因码,
  osl.reason AS 详细备注,
  u.nickname AS 操作人,
  osl.createdAt AS 取消时间,
  osl.metadata AS 副作用快照
FROM order_status_logs osl
JOIN orders o ON osl.orderId = o.id
JOIN students s ON o.studentId = s.id
JOIN campuses c ON o.campusId = c.id
LEFT JOIN users u ON osl.operatorId = u.id
WHERE o.no = 'O20260505XXXXXX'  -- 客户提供的订单号
  AND osl.toStatus = 30
ORDER BY osl.createdAt DESC;
```

### 4.5 教师（teacher）

教师**不直接操作订单**，仅有以下场景会接触订单信息：
- 班级学员名单（间接关联订单的 ClassHour）
- 学员的课时余额（来自 ClassHour）

教师**不能**：取消订单、查看价格细节、申请退款。

---

## 五、常见问题排查

### 🔥 Q1：客户说我已支付，但订单显示「待支付」
**排查步骤**：
1. 进订单详情页看 Payment 区块
2. 检查 `Payment.reviewStatus`：
   - `1=待审核` → 让财务审核线下凭证
   - `3=审核拒绝` → 让客户重新提交凭证（点"重新提交凭证"按钮）
3. 检查 `Payment.status`：
   - `0=待支付` → 客户实际没付
   - `30=已关闭` → 之前的二维码过期/被关闭，让客户重新点"去支付"生成新二维码
4. 微信/支付宝场景：让客户提供支付截图（含订单号），到财务对账

### 🔥 Q2：取消订单后客户问"我的定金为什么没退到银行卡？"
**正确解释**：
> "您的定金 ¥X 已经从订单里释放回您的账户，目前显示为「可用」状态，您可以下次抵扣其他订单。如果您希望现金退到银行卡，需要单独提交退款申请，由财务审批后退款（约 1-3 个工作日）。"

**操作引导**：到学生详情页"定金 tab" → 申请退款 → 财务审批

### 🔥 Q3：优惠券显示「已使用」但订单已取消
**根因**：cron 没释放 `pendingReleaseAt` 标记的优惠券（Phase 2 撤销窗口启用后才有此问题）

**Phase 1 不会出现**：当前所有取消都是立即真释放。

**Phase 2 排查**（上线后）：
```sql
-- 查找所有过期未释放的冻结优惠券
SELECT * FROM coupons
 WHERE pendingReleaseAt IS NOT NULL
   AND pendingReleaseAt < NOW() - INTERVAL '15 minutes';
```
如果有结果 → cron `release-pending` 没跑，需要 SSH 重启 app-claude 容器。

### 🔥 Q4：销售误点取消，怎么恢复？
**Phase 1.5 当前**（无撤销）：
1. 联系校管/超管
2. 校管用"运营作废"原因取消该（已 status=30）订单 — 等等，这操作其实毫无意义因为订单已经 status=30
3. **真正的恢复路径**：直接**重新创建**一个订单，沿用原学生 + 原 SKU
4. 备注里写明"原订单 OXX 因销售误操作取消，本单为重建"

**Phase 2 上线后**：取消后 15 分钟内 toast 点"撤销"即可，无需重建。

### 🔥 Q5：审批中的订单为什么不能取消？
**业务逻辑**：审批人正在看的订单不应该被销售单方面取消（避免审批人通过审批后才发现订单已经没了）。

**正确流程**：
1. 销售联系审批人（campus_admin/super_admin）
2. 让审批人**拒绝**此订单（写明拒绝原因"销售要求取消"）
3. 拒绝后 approvalStatus=3，销售可以选择：
   - 编辑重提交（修正问题后再走审批）
   - 取消订单（彻底放弃）

### 🔥 Q6：取消量突然异常增高，怎么排查？
**查询 SQL**：
```sql
-- 最近 7 天每日取消量
SELECT
  DATE(cancelledAt) AS 日期,
  COUNT(*) AS 取消数,
  COUNT(DISTINCT cancelledById) AS 操作人数,
  campusId,
  cancelReasonCode,
  COUNT(*) AS 该原因码次数
FROM orders
WHERE cancelledAt > NOW() - INTERVAL '7 days'
GROUP BY DATE(cancelledAt), campusId, cancelReasonCode
ORDER BY 日期 DESC, 取消数 DESC;
```
- 如果某操作人取消量异常 → 可能误操作
- 如果某原因码异常增多 → 业务侧问题（如新课程定价不合理）
- Phase 2 接入 Sentry 后会自动告警

---

## 六、SQL 速查（DBA / 财务对账用）

### 订单 / 取消相关

```sql
-- 1. 某段时间所有取消订单（含金额）
SELECT
  o.no, s.name, c.name AS 校区, o.payPrice,
  osl.reasonCode, osl.reason,
  u.nickname AS 操作人,
  osl.createdAt AS 取消时间,
  (osl.metadata->>'releasedDepositAmount')::int / 100.0 AS 释放定金元
FROM orders o
JOIN order_status_logs osl ON osl.orderId = o.id AND osl.toStatus = 30
JOIN students s ON o.studentId = s.id
JOIN campuses c ON o.campusId = c.id
LEFT JOIN users u ON osl.operatorId = u.id
WHERE osl.createdAt BETWEEN '2026-05-01' AND '2026-06-01';

-- 2. 取消单金额聚合（按校区 / 按原因码）
SELECT
  c.name AS 校区,
  osl.reasonCode AS 原因码,
  COUNT(*) AS 取消单数,
  SUM((osl.metadata->>'closedPaymentAmount')::int) / 100.0 AS 关闭支付单总额元,
  SUM((osl.metadata->>'releasedDepositAmount')::int) / 100.0 AS 释放定金总额元,
  SUM((osl.metadata->>'releasedCouponAmount')::int) / 100.0 AS 释放优惠券总额元
FROM order_status_logs osl
JOIN orders o ON osl.orderId = o.id
JOIN campuses c ON o.campusId = c.id
WHERE osl.toStatus = 30
  AND osl.createdAt BETWEEN '2026-05-01' AND '2026-06-01'
GROUP BY c.name, osl.reasonCode
ORDER BY c.name, 取消单数 DESC;

-- 3. 找出"运营作废"操作（异常监控）
SELECT
  o.no, s.name, u.nickname AS 操作人, osl.reason, osl.createdAt
FROM order_status_logs osl
JOIN orders o ON osl.orderId = o.id
JOIN students s ON o.studentId = s.id
LEFT JOIN users u ON osl.operatorId = u.id
WHERE osl.reasonCode = 'operational_void'
  AND osl.createdAt > NOW() - INTERVAL '30 days'
ORDER BY osl.createdAt DESC;

-- 4. 查 payment.status 分布（财务对账核心）
SELECT status,
  CASE status
    WHEN 0 THEN '待支付'
    WHEN 10 THEN '已支付'
    WHEN 20 THEN '已退款'
    WHEN 30 THEN '已关闭'
    ELSE '未知' END AS 状态,
  COUNT(*) AS 数量,
  SUM(price) / 100.0 AS 总金额元
FROM payments
GROUP BY status
ORDER BY status;

-- 5. 数据完整性检查：是否有"待审批中"的取消单（正常应为 0）
SELECT COUNT(*) FROM orders
WHERE status = 30 AND approvalStatus = 1;
```

### 业务数据回滚（应急用）

如果发现新代码 bug 误取消了订单，凭 OrderStatusLog.metadata 反向恢复：

```sql
-- 步骤 1：找出误取消窗口的订单
WITH wrong_cancels AS (
  SELECT orderId, fromStatus, metadata
  FROM order_status_logs
  WHERE createdAt BETWEEN '2026-XX-XX HH:MM' AND '...'
    AND toStatus = 30
)
SELECT * FROM wrong_cancels LIMIT 100;  -- 先确认范围

-- 步骤 2：恢复订单状态（务必在事务里执行）
BEGIN;
UPDATE orders SET
  status = osl.fromStatus,
  cancelledAt = NULL, cancelReasonCode = NULL,
  cancelReason = NULL, cancelledById = NULL
FROM order_status_logs osl
WHERE orders.id = osl.orderId
  AND osl.toStatus = 30
  AND osl.createdAt BETWEEN '...' AND '...';

-- 步骤 3：反向锁回优惠券
UPDATE coupons SET
  status = 2, orderId = osl.orderId, dealTime = osl.createdAt
FROM order_status_logs osl
WHERE coupons.id = ANY(
    ARRAY(SELECT jsonb_array_elements_text(osl.metadata->'releasedCouponIds'))
  )
  AND osl.toStatus = 30
  AND osl.createdAt BETWEEN '...' AND '...';

-- 步骤 4：反向锁回定金（同模式）
UPDATE deposits SET
  status = 2, appliedOrderId = osl.orderId, appliedAt = osl.createdAt
FROM order_status_logs osl
WHERE deposits.id = ANY(
    ARRAY(SELECT jsonb_array_elements_text(osl.metadata->'releasedDepositIds'))
  )
  AND osl.toStatus = 30
  AND osl.createdAt BETWEEN '...' AND '...';

-- 步骤 5：反向恢复支付单（status=30 → 0）
UPDATE payments SET status = 0
WHERE id = ANY(
    ARRAY(SELECT jsonb_array_elements_text(osl.metadata->'closedPaymentIds'))
    FROM order_status_logs osl
    WHERE osl.toStatus = 30
      AND osl.createdAt BETWEEN '...' AND '...'
  );

-- 确认无误后
COMMIT;
-- 出问题
ROLLBACK;
```

⚠️ **执行回滚 SQL 前必须**：
1. 先 SELECT 验证范围
2. 在事务里执行
3. dump 一份取消的快照（防止再次出错）
4. 通知所有受影响用户

---

## 七、Phase 2 已上线能力速览（2026-05-06 起）

> **状态**：印象城旗舰校区灰度运行中；其他校区维持 Phase 1 老路径。完整 SOP 见 [§ 八](#八phase-2-灰度运维-sop)。

### 7.1 二维码过期 + 切换支付方式（B/C 场景）✅
- 二维码过期（`expireTime < now`）系统自动 status=30（cron 每 10 分钟）
- 订单创建超 `ORDER_PAYMENT_TIMEOUT_HOURS`（默认 24h）未支付 → 系统自动取消（reasonCode=payment_timeout，operatorId=null）
- 用户切换支付方式时旧 Payment 自动 status=30 + 清 unique 字段（保留审计），新 Payment 创建

### 7.2 撤销窗口 15 分钟 ✅（仅灰度白名单内校区）
- 取消后 toast 显示"撤销"按钮（duration=15s）
- 详情页 CancelLogCard 显示"⏱ 还可在 X 分钟内撤销取消"+ 倒计时
- 副作用模式：**软冻结**（status 不变，仅打 `pendingReleaseAt` 标记）→ 15min 后 cron 真释放
- 撤销期间优惠券/定金对其他订单**不可见、不可用**（status 仍是已使用）
- 灰度外校区维持 Phase 1 **硬释放**模式（取消即真释放，不可撤销）

### 7.3 Outbox 异步事件 ✅
- 取消订单后异步触发：
  - **微信通知**学生家长（公众号"模板消息"，订单卡片 5 字段：学员姓名/报名课程/金额/取消原因/订单编号）
  - **Lead 状态自动重算**（无已支付订单 → achievementStatus 置 null，销售看到学生回到"跟进中"）
- 失败自动重试（指数退避 1+2+4+8+16=31min，5 次后 status=dead_letter）

### 7.4 灰度 + 监控 ✅
- Feature flag 控制（env：`FF_ORDER_CANCEL_PHASE2` + `FF_ORDER_CANCEL_PHASE2_CAMPUSES`）
- 取消量异常监控（cron 每日凌晨 1 点写 metrics_daily，3σ 异常告警）

### 7.5 长期路线图（Phase 2.5+）
- **取消 + 退款统一入口**（Stripe / Shopify 范式）：用户视角永远只点"取消"按钮，后端按 status 自动分流
- **依赖**：必须先接入微信支付 V3 / 支付宝退款 SDK（详见 todo.md "TODO：线上退款接入"）

---

## 八、Phase 2 灰度运维 SOP

> **当前灰度状态**：仅 `cmokpw18t00jnqo01rvxr0mck`（印象城旗舰校区）启用 Phase 2，其他校区维持 Phase 1。
> **运维节奏**：印象城跑稳 3 天 → 全量上线；任何指标红灯立即回滚到上一档。

### 8.1 每日健康检查（必做，1 分钟）

**命令**：
```bash
bash scripts/phase2-daily-health-check.sh
```

**5 个指标判读**：

| # | 指标 | 期望值 | 红灯应对 |
|---|---|---|---|
| 1 | Outbox 死信队列（dead_letter）| **0** | 看 `lastError` 字段排查对应 handler |
| 2 | 微信通知失败（24h 内 status=2）| **≤2 偶发可接受** | 多于此说明 templateId 失效 / access_token 异常 / 字段名漂移 |
| 3 | 印象城最近 7 天取消量 | **单日 ≤5（按现规模）** | 飙到 20+ → 销售误用或业务异常 |
| 4 | 撤销窗口异常滞留（>30min 未释放）| **4 张表全部 = 0** | 非 0 → cron 漏跑，重启 app-claude |
| 5 | Outbox 状态分布（pending）| **<50** | pending 堆积 → outbox-worker 卡死，重启容器 |

**单条排查 SQL**：

```sql
-- 看一条具体死信的错误
SELECT topic, payload, "retryCount", "lastError", "createdAt"
FROM outbox_events WHERE status = 'dead_letter' ORDER BY "createdAt" DESC LIMIT 5;

-- 看一条具体微信失败的错误码
SELECT type, content, "errorMsg", "createdAt"
FROM wechat_notifications WHERE status = 2 ORDER BY "createdAt" DESC LIMIT 5;
```

### 8.2 全量上线 SOP（灰度跑稳 3 天后）

**前置条件**：
- [ ] 连续 3 天健康检查 5 项全绿
- [ ] 至少 1 个真实学生取消订单后家长**真收到**通知卡片（手动确认）
- [ ] 业务方（校区运营 / 财务）确认"取消记录"功能符合预期

**执行命令**（远程改 env + 重启容器，不需要重 build 镜像）：

```bash
# Step 1: 清空灰度白名单（设为空 = 全开）
ssh deploy@ems.ben-le.cn 'sed -i "s/^FF_ORDER_CANCEL_PHASE2_CAMPUSES=.*/FF_ORDER_CANCEL_PHASE2_CAMPUSES=/" /opt/ems/.env.production.local && grep "FF_ORDER_CANCEL_PHASE2" /opt/ems/.env.production.local'

# Step 2: 重启 app-claude
ssh deploy@ems.ben-le.cn 'cd /opt/ems && docker compose -f docker-compose.prod.yml up -d --force-recreate app-claude'
```

**生效后**：所有校区从此走 Phase 2（撤销窗口 / outbox / 二维码过期 / 24h 自动取消）。

**全量后第 1 天必做**：再跑一次 §8.1 健康检查，确认其他校区取消事件被正常处理。

### 8.3 三层回滚预案

#### 🟡 层 1：缩回灰度（推荐 — 用于"某校区/某个流程偶发异常"）

```bash
# 回到仅印象城灰度
ssh deploy@ems.ben-le.cn 'sed -i "s/^FF_ORDER_CANCEL_PHASE2_CAMPUSES=.*/FF_ORDER_CANCEL_PHASE2_CAMPUSES=cmokpw18t00jnqo01rvxr0mck/" /opt/ems/.env.production.local'
ssh deploy@ems.ben-le.cn 'cd /opt/ems && docker compose -f docker-compose.prod.yml up -d --force-recreate app-claude'
```

#### 🟠 层 2：完全关闭 Phase 2（用于"软冻结/撤销窗口"出严重 bug）

```bash
# 所有校区回到 Phase 1 硬释放老路径
ssh deploy@ems.ben-le.cn 'sed -i "s/^FF_ORDER_CANCEL_PHASE2=.*/FF_ORDER_CANCEL_PHASE2=false/" /opt/ems/.env.production.local && cd /opt/ems && docker compose -f docker-compose.prod.yml up -d --force-recreate app-claude'
```

⚠️ 注意：
- `release-pending` cron 不依赖 FF，**已经冻结的 pendingReleaseAt 记录仍会被释放**（safe）
- `expire-payments` 在 FF=false 时不再自动取消订单，但已经过期的 Payment 仍会被关闭（这是它的兜底逻辑）

#### 🔴 层 3：代码回滚（极端：发现某 commit 引入数据破坏）

```bash
git revert <bad-commit-hash>     # 反向生成新 commit，安全可逆
./redeploy.sh                     # 重新构建镜像 + 部署
```

回退后：
- 数据库 schema 字段保留（pendingReleaseAt / cancelledAt 等无害留空）
- 旧代码不读这些字段，零冲突
- OrderStatusLog 审计记录保留（旧代码不展示 UI 但表数据无损）

#### 业务数据回滚（误取消批量恢复，详见 §6 SQL 速查）

如果某次操作误取消了一批订单 → 用 OrderStatusLog.metadata 反向恢复：
```sql
-- 模板见 §6 "业务数据回滚"
WITH wrong_cancels AS (
  SELECT "orderId", "fromStatus", metadata FROM order_status_logs
  WHERE "createdAt" BETWEEN 'YYYY-MM-DD HH:MM' AND '...' AND "toStatus" = 30
) SELECT * FROM wrong_cancels;
-- 再 BEGIN; UPDATE; COMMIT/ROLLBACK
```

### 8.4 Cron worker 异常排查

4 个 cron 任务都跑在 app-claude 容器内，由 Next.js 15 instrumentation hook 启动。

**查 cron 是否还活着**：
```bash
ssh deploy@ems.ben-le.cn 'docker logs --tail 200 app-claude 2>&1 | grep "\[cron"'
```

期望看到：
- `[cron] 已注册: expire-payments（每 600s）`
- `[cron] 已注册: release-pending（每 60s）`
- `[cron] 已注册: outbox-worker（每 5s）`
- `[cron] 已注册: daily-metrics（每 3600s）`

**单 job 失败的日志**：
```bash
# expire-payments 报错
ssh deploy@ems.ben-le.cn 'docker logs --tail 500 app-claude 2>&1 | grep "cron:expire-payments"'

# outbox-worker 报错
ssh deploy@ems.ben-le.cn 'docker logs --tail 500 app-claude 2>&1 | grep "cron:outbox\|outbox]"'
```

**重启 cron**（不重启数据库 / 反代）：
```bash
ssh deploy@ems.ben-le.cn 'docker restart app-claude'
```

容器 restart 后 cron 会自动 catch up（启动时立即跑一次每个 job），不会丢任务。

### 8.5 微信通知模板配置维护

**当前模板信息**：
- AppID：`wx76d6d4eb617cae3a`（服务号「本乐宇宙」）
- 入口：mp.weixin.qq.com → 广告与服务 → 模板消息（**不是订阅通知**）
- 模板 ID：`fCG6G0Dvxw2WdYpORVpJdEnWbAiv2VdOGUEW5rMgDno`
- 字段映射：thing7=学员姓名 / thing6=报名课程 / amount2=金额 / const4=取消原因 / character_string9=订单编号
- 8 个原因码枚举值已审核通过（注意"其他原因"而非"其他"）

**模板字段名变更场景**（如重新申请新模板）：
1. 后台拿新模板 ID + 5 个新字段名
2. SSH 改 `/opt/ems/.env.production.local` 对应的 `WECHAT_ORDER_CANCEL_*` 变量
3. `docker compose up -d --force-recreate app-claude` 重启即可（不需要重新 build）

**模板枚举值变更场景**（如新增/重命名取消原因）：
1. 微信后台模板"管理枚举值"加新枚举（≤20 字）
2. 等审核通过
3. 同步改代码 `src/lib/order-cancel-reasons.ts` 的 `label` 字段
4. `./redeploy.sh` 完整部署（必须重新 build，因为代码改了）

⚠️ **重要**：微信侧 label 与代码侧 label **必须严格一致**，差一个字模板消息就会被微信拒收（errcode 47003 之类）。

---

## 文档维护

- **更新触发**：当 cancelOrder service / 状态机 / 角色权限矩阵变更时必须同步本文档
- **维护人**：负责订单模块的工程师
- **关联文档**：
  - `tasks/lessons.md` —— 历史踩坑沉淀（Phase 1 关键条目 #106/#107/#108）
  - `tasks/todo.md` —— Phase 2 详细任务清单
  - `docs/user-manual.md` —— 全功能用户手册（订单模块为本手册的子集）
  - `docs/deploy-guide.md` —— 部署/Cron/迁移操作指南
