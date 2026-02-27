# 研究报告：转化与复杂订单流（任务 4.2）

> 产出时间：2026-02-27
> 数据来源：Playwright 自动化探测 + API 拦截分析
> 对应任务：Phase 1 任务 4.2 - 转化与复杂订单流

---

## 1. 业务流程总览

旧系统的订单流遵循以下核心路径：

```
线索(Leads) → 订单创建(Order) → 支付(Pay) → 成交办理(Achievement) → 合同生成(Agreement) → 报名(Enroll)
```

### 1.1 关键发现

1. **订单系统基于芋道商城（yudao-mall）二次开发**：保留了商城的 SPU/SKU、物流、售后等概念，但在教育场景下重新定义了含义
2. **"课程"被建模为"商品(Product)"**：使用 SPU（课程）+ SKU（课时规格）体系
3. **支付渠道复杂**：除标准微信/支付宝外，有大量"第三方监管平台"渠道（supervise），是教育行业资金监管的特殊需求
4. **优惠体系多层叠加**：组合优惠、优惠券、优惠码、调价申请（董事长/校长特批）四大优惠类型可叠加
5. **订单-合同-报名三位一体**：一个订单可生成多份合同（每个 SKU 对应一份），合同含电子签名

---

## 2. 核心实体与数据模型

### 2.1 trade_order（交易订单表）

**来源 API**: `GET /admin-api/trade/order/page`
**总数据量**: 19,273 条

| 字段名 | 类型 | 说明 | 值样本 |
|--------|------|------|--------|
| id | INT | 订单主键 | 19468 |
| no | VARCHAR | 订单编号 | "o202602261745341" (格式: o+年月日时分秒+序号) |
| createTime | BIGINT(ms) | 创建时间戳 | 1772099135000 |
| type | INT | 订单类型 | 0=普通订单, 1=秒杀, 2=拼团, 3=砍价 |
| terminal | INT | 终端来源 | 15 |
| userId | BIGINT(FK) | 家长用户ID | → system_users.id |
| leadsId | BIGINT(FK) | 线索ID | → marketing_leads.id |
| deptId | BIGINT(FK) | 校区ID | → system_dept.id |
| studentId | BIGINT(FK) | 学生ID | → student_info.id |
| sellerId | BIGINT(FK) | 销售人员ID | → system_users.id |
| sellerName | VARCHAR | 销售人员名称 | "兰云超Lotus" |
| status | INT | 订单状态 | 0=待支付, 10=已支付, 30=已完成, 40=已取消 |
| productCount | INT | 商品数量 | 1 |
| payOrderId | BIGINT(FK) | 支付订单ID | → pay_order.id |
| payStatus | BOOLEAN | 支付状态 | true/false |
| payTime | BIGINT(ms) | 支付时间 | |
| payChannelCode | VARCHAR | 支付渠道编码 | "supervise", "wx_native" 等 |
| **价格字段（单位：分）** | | | |
| totalPrice | INT | 商品原价合计 | 399800 (=3998元) |
| discountPrice | INT | 活动折扣 | 0 |
| deliveryPrice | INT | 配送费 | 0（教育场景不使用） |
| adjustPrice | INT | 调价金额（负数=减价） | -99800 |
| materialPrice | INT | 教材费 | 10000 (=100元) |
| activityPrice | INT | 活动优惠 | 0 |
| payPrice | INT | 实际支付金额 | 310000 (=3100元) |
| refundPrice | INT | 已退款金额 | 0 |
| couponId | BIGINT | 优惠券ID | null |
| couponPrice | INT | 优惠券金额 | 0 |
| **成交相关** | | | |
| achievementStatus | VARCHAR | 成交办理状态 | "hold"=待办理, "done"=已办理 |
| statisticsTime | BIGINT(ms) | 统计时间 | null |
| **物流字段（教育场景复用）** | | | |
| deliveryType | INT | 交付类型 | 2 |
| pickUpStoreId | INT | 取货门店ID（可能映射校区） | 1 |
| pickUpVerifyCode | INT | 取货验证码 | 72533811 |
| **审计字段** | | | |
| creatorName | VARCHAR | 创建者名称 | "兰云超Lotus" |
| deptName | VARCHAR | 校区名称 | null |
| createTimeString | VARCHAR | 格式化创建时间 | "2026-02-26 17:45:35" |

**价格计算公式**:
```
payPrice = totalPrice + materialPrice + deliveryPrice - discountPrice - adjustPrice - couponPrice - activityPrice
```

注意: `adjustPrice` 在订单表是负数表示减价，但在 orderItem 中是正数表示优惠额度。

---

### 2.2 trade_order_item（订单项表）

**嵌套在订单数据的 `items` 数组中**

| 字段名 | 类型 | 说明 | 值样本 |
|--------|------|------|--------|
| id | INT | 订单项ID | 34104 |
| userId | BIGINT(FK) | 用户ID | |
| orderId | BIGINT(FK) | 订单ID | → trade_order.id |
| spuId | BIGINT(FK) | 课程SPU ID | → product_spu.id |
| spuName | VARCHAR | 课程名称 | "2026春英文戏剧课程" |
| name | VARCHAR | 商品名称 | 同 spuName |
| skuId | BIGINT(FK) | SKU ID | → product_sku.id |
| picUrl | VARCHAR | 图片URL | |
| count | INT | 数量 | 1 |
| period | INT | 课时数 | 30 |
| price | INT(分) | 原价 | 399800 |
| **多级优惠拆分** | | | |
| discountPrice | INT(分) | 折扣金额 | 0 |
| materialPrice | INT(分) | 教材费 | 10000 |
| activityPrice | INT(分) | 活动优惠 | 0 |
| adjustPrice | INT(分) | 调价总优惠 | 99800 |
| combinationDiscountPrice | INT(分) | 组合优惠金额 | 0 |
| concessionDiscountPrice | INT(分) | 优惠券金额 | 0 |
| codeDiscountPrice | INT(分) | 优惠码金额 | 0 |
| adjustDiscountPrice | INT(分) | 调价申请金额 | 99800 |
| walletDiscountPrice | INT(分) | 钱包抵扣金额 | 0 |
| materialDiscountPrice | INT(分) | 教材费优惠 | 0 |
| payPrice | INT(分) | 实付金额 | 310000 |
| orderPartPrice | INT(分) | 分单金额 | null |
| orderDividePrice | INT(分) | 分成金额 | null |
| afterSaleStatus | INT | 售后状态 | 0=未售后, 1=售后中, 2=已退款 |
| properties | Array | SKU 规格属性 | [{propertyName:"市场",valueName:"一级市场"}, {propertyName:"课时",valueName:"30课时"}] |

**优惠金额拆分关系**:
```
adjustPrice = combinationDiscountPrice + concessionDiscountPrice + codeDiscountPrice + adjustDiscountPrice + walletDiscountPrice + materialDiscountPrice
```

---

### 2.3 product_spu（课程SPU表 - 标准化商品单元）

**来源 API**: `GET /admin-api/product/spu/page`
**总数据量**: 70 条（活跃状态）

| 字段名 | 类型 | 说明 | 值样本 |
|--------|------|------|--------|
| id | INT | SPU ID | 662 |
| name | VARCHAR | 课程名称 | "2026春英文戏剧课程" |
| categoryId | BIGINT(FK) | 分类ID | 67 (→ 英文戏剧课程 > 常规课) |
| brandId | BIGINT(FK) | 品牌ID | 1 |
| seasonTag | VARCHAR | 季度标签 | "2026_spring" |
| periodType | INT | 课时类型 | 1 |
| unit | INT | 单位 | 1 (课时) |
| specType | BOOLEAN | 是否多规格 | true |
| status | INT | 状态 | 0=仓库中, 1=销售中, -1=回收站 |
| price | INT(分) | 最低价 | 10000 |
| marketPrice | INT(分) | 市场价 | 10000 |
| costPrice | INT(分) | 成本价 | 10000 |
| stock | INT | 库存 | 894865（非常大的数字，可能代表总可售课时） |
| sort | INT | 排序 | 5 |
| picUrl | VARCHAR | 图片 | |
| sliderPicUrls | JSON | 轮播图 | |
| description | TEXT | HTML描述 | |
| salesCount | INT | 销量 | 0 |

**SPU 命名规则**: `{年份}{季度}{课程类型}` 如 "2026春英文戏剧课程"

---

### 2.4 product_sku（课程SKU表 - 嵌套在 SPU 详情中）

通过订单数据 properties 字段推断的 SKU 规格体系：

| 规格维度(Property) | 规格值(Value) | 说明 |
|-------------------|--------------|------|
| 市场 (propertyId=20) | 一级市场 (valueId=44) | 市场层级分类 |
| 市场 (propertyId=20) | 二级市场 (valueId=45) | |
| 课时 (propertyId=23) | 30课时 (valueId=53) | 课时包大小 |
| 课时 (propertyId=23) | 60课时 (valueId=54) | |
| 课时 (propertyId=23) | 80课时 (valueId=67) | |

**SKU 价格示例**（从订单数据推断）:
| 课时 | 单价(元) | 教材费(元) |
|------|---------|-----------|
| 30课时 | 3,098 - 3,998 | 100 |
| 60课时 | 6,998 | 200 |
| 80课时 | 5,996 - 5,996 | 400 |

---

### 2.5 product_category（课程分类表 - 四级树形结构）

**来源 API**: `GET /admin-api/product/category/list`

```
课程分类树:
├── 英文戏剧课程 (id=65, parentId=0) [allowReceipt=false, allowAgreement=true]
│   └── 常规课 (id=67, parentId=65)
├── 中文戏剧课程 (id=66, parentId=0) [allowReceipt=false, allowAgreement=true]
│   └── 常规课 (id=68, parentId=66)
├── 其他课程 (id=62, parentId=0) [allowReceipt=true, allowAgreement=true]
│   ├── 英文戏剧营 (id=70)
│   ├── 中文戏剧营 (id=72)
│   ├── 补充课包 (id=73)
│   ├── 本乐学习力融入课程 (id=79)
│   └── 戏剧社 (id=80)
├── 周边产品 (id=63, parentId=0) [allowReceipt=true, allowAgreement=false]
│   ├── 1. 押金类 (id=69)
│   ├── 2. 教辅&周边产品类 (id=74)
│   ├── NLP冬/夏令营 (id=71)
│   ├── 3. 优惠券 (id=75)
│   ├── 4. 福利课（课耗对象） (id=76)
│   ├── 5. 活动收入 (id=77)
│   └── 6. 体验课包（课耗对象） (id=78)
└── [弃用] 旧分类 (status=1)
```

**分类特殊属性**:
- `allowThirdPay`: 是否允许第三方支付
- `allowReceipt`: 是否生成收据
- `allowAgreement`: 是否生成合同

---

### 2.6 pay_order（支付订单表）

**来源 API**: `GET /admin-api/pay/order/page`, `GET /admin-api/pay/order/get-detail`
**总数据量**: 19,306 条

| 字段名 | 类型 | 说明 | 值样本 |
|--------|------|------|--------|
| id | INT | 支付订单ID | 19686 |
| no | VARCHAR | 支付单号 | "P202602261750461" |
| appId | INT(FK) | 支付应用ID | 15 |
| appName | VARCHAR | 支付应用名称 | "028微信+028支付宝" |
| channelId | INT(FK) | 支付渠道ID | 70 |
| channelCode | VARCHAR | 渠道编码 | "supervise" |
| channelName | VARCHAR | 渠道名称 | "印象城-应急码" |
| merchantOrderId | VARCHAR | 商户订单号 | "19468"（=trade_order.id） |
| subject | VARCHAR | 商品标题 | "英文戏剧课程" |
| body | VARCHAR | 商品描述 | "英文戏剧课程" |
| price | INT(分) | 支付金额 | 310000 |
| channelFeeRate | DECIMAL | 手续费率 | 0 |
| channelFeePrice | INT(分) | 手续费 | 0 |
| status | INT | 状态 | 0=等待支付, 10=支付成功, 20=已退款, 30=支付关闭 |
| userIp | VARCHAR | 用户IP | "0.0.0.0" |
| notifyUrl | VARCHAR | 回调URL | "http://127.0.0.1:48080/app-api/trade/order/update-paid" |
| successTime | BIGINT(ms) | 成功时间 | |
| expireTime | BIGINT(ms) | 过期时间 | |
| channelOrderNo | VARCHAR | 渠道订单号 | "SUPERVISE-P-P202602261750461" |
| channelUserId | VARCHAR | 渠道用户ID | "" |
| refundPrice | INT(分) | 已退款金额 | 0 |
| extensionId | INT | 扩展ID | 21563 |

---

### 2.7 pay_campus_app（校区支付应用关联表）

**来源 API**: `GET /admin-api/pay/campus-app/page`
**总数据量**: 18 条

| 字段名 | 类型 | 说明 |
|--------|------|------|
| id | INT | 主键 |
| deptId | BIGINT(FK) | 校区ID |
| payAppId | BIGINT(FK) | 支付应用ID |
| remark | VARCHAR | 备注（含公司编码） |
| createTime | BIGINT(ms) | 创建时间 |

**意义**: 每个校区对应不同的支付应用（不同的商户号/公司主体）。

---

### 2.8 pay_refund（退款订单表）

**来源 API**: `GET /admin-api/pay/refund/page`
**总数据量**: 2 条（仅有测试数据）

| 字段名 | 类型 | 说明 |
|--------|------|------|
| id | INT | 退款ID |
| no | VARCHAR | 退款单号 | "R202312052231311" |
| appId | INT(FK) | 支付应用ID |
| channelCode | VARCHAR | 退款渠道 |
| orderId | INT(FK) | 支付订单ID |
| merchantOrderId | VARCHAR | 商户订单号 |
| merchantRefundId | VARCHAR | 商户退款号 |
| status | INT | 0=等待退款, 10=退款成功, 20=退款失败 |
| payPrice | INT(分) | 支付金额 |
| refundPrice | INT(分) | 退款金额 |
| reason | VARCHAR | 退款原因 |
| channelRefundNo | VARCHAR | 渠道退款号 |
| successTime | BIGINT(ms) | 成功时间 |
| channelNotifyData | TEXT(JSON) | 渠道回调数据 |

---

### 2.9 trade_order_agreement（订单合同表）

**来源 API**: `GET /admin-api/trade/order-agreement/page`
**总数据量**: 615 条

| 字段名 | 类型 | 说明 | 值样本 |
|--------|------|------|--------|
| id | INT | 合同ID | 12104 |
| userId | BIGINT(FK) | 用户ID | |
| studentId | BIGINT(FK) | 学生ID | |
| orderId | BIGINT(FK) | 订单ID | → trade_order.id |
| orderItemId | BIGINT(FK) | 订单项ID | → trade_order_item.id |
| agreementNo | VARCHAR | 合同编号 | "o202601021421041-18645-33049-1" |
| name | VARCHAR | 合同名称 | "陈泽新-2026春英文戏剧课程30课时-1" |
| status | INT | 状态 | 1=已生成, 2=已发送, 3=已作废, 4=已弃用 |
| formData | TEXT(JSON) | 合同表单数据（极大） | 见下方详细分析 |
| receiverMail | VARCHAR | 收件邮箱 | |
| sendStatus | INT | 发送状态 | 1 |
| sentTime | BIGINT(ms) | 发送时间 | |

**合同编号规则**: `{订单号}-{订单ID}-{订单项ID}-{序号}`

**formData 合同表单字段详解**:

```json
{
  // 学生信息
  "student_name": "陈泽新",
  "gender": "男",
  "day_of_birth": "2017-09-28",
  "id_no": "441900201709281034",
  "grade": "二年级",
  "classes": "0",
  "school_name": "东莞市南城阳光第四小学",

  // 家长/购买人信息
  "buyer": "陈洁芳",
  "parent_name": "陈洁芳",
  "parent_relation": "母亲",
  "buyer_phone": "15818391839",
  "buyer_id_no": "441900198602013529",
  "buyer_address": "广东省 东莞市 南城街道 万科金悦香树15栋",
  "mobileList": [{"mobile": "15818391839", "mobileRelation": "mom"}],

  // 校区/公司信息
  "campus": "东莞市南城本乐戏剧培训中心有限公司",
  "campus_phone": "13532860724",
  "address": "广东省东莞市南城街道西平社区宏伟路1号时代城广场F2",
  "location": "东莞市南城区",
  "areaCode": 441903,
  "seal": "https://statics.beloveddrama.com/020公章.png",
  "representative": "王姣Jane",

  // 课程信息
  "spuId": 662,
  "course_name": "2026春英文戏剧课程",
  "course_year": "26",
  "season": "春",
  "period": 30,
  "period_price": 3998,

  // 价格信息
  "pay_price": "4098.00",
  "total_price": "3113.66+111.00",
  "material_price": "100.00",
  "wallet_price": "其中钱包（定金）支付了￥111.00",
  "adjustPrice": 98434,
  "activity_price": 0,
  "combinationDiscountPrice": 0,
  "concessionDiscountPrice": 0,
  "codeDiscountPrice": 0,
  "adjustDiscountPrice": 87334,
  "walletDiscountPrice": 11100,
  "materialDiscountPrice": 0,

  // 签约信息
  "signDate": "2026-02-28T16:00:00.000Z",
  "sign_year": "2026",
  "sign_month": "03",
  "sign_date": "01",
  "buyer_sign": "https://statics.beloveddrama.com/order/agreement/sign_buyer_xxx",
  "representative_sign": "https://statics.beloveddrama.com/order/agreement/sign_representative_xxx",
  "buyer_sign_year": "2026",
  "buyer_sign_month": "03",
  "buyer_sign_date": "01",

  // 支付信息
  "pay_year": "2026",
  "pay_month": "03",
  "pay_date": "01",
  "pay_date1": "2026-01-11",
  "pay_type": 3,
  "third": 1,

  // 课程时间
  "start_date1": ["2026-01-21", "2026-04-21"],

  // 备注
  "remark": "董事长特批优惠：873.34元；"
}
```

---

### 2.10 trade_order_discount_log（订单优惠记录表）

**来源 API**: `GET /admin-api/trade/order-discount-log/page`
**总数据量**: 4,729 条（promotionType=1 即组合优惠）

| 字段名 | 类型 | 说明 | 值样本 |
|--------|------|------|--------|
| deptId | BIGINT(FK) | 校区ID | |
| userId | BIGINT(FK) | 用户ID | |
| studentId | BIGINT(FK) | 学生ID | |
| leadsId | BIGINT(FK) | 线索ID | |
| orderId | BIGINT(FK) | 订单ID | |
| beforePrice | INT(元) | 优惠前价格 | 6396 |
| discountPrice | INT(元) | 优惠金额 | 900 |
| afterPrice | INT(元) | 优惠后价格 | 5496 |
| promotionType | INT | 优惠类型 | 1=组合优惠, 2=优惠券, 3=优惠码, 4=调价申请, 6=钱包抵扣 |
| content | VARCHAR | 优惠描述 | "校长特批优惠" |
| combinationId | BIGINT | 组合优惠ID | 243 |
| concessionId | BIGINT | 优惠券ID | null |
| promotionCodeId | BIGINT | 优惠码ID | null |
| adjustId | BIGINT | 调价申请ID | null |
| sellerId | BIGINT(FK) | 销售人员ID | |
| sellerName | VARCHAR | 销售名称 | |
| deptName | VARCHAR | 校区名称 | |
| studentName | VARCHAR | 学生名称 | |
| createTime | BIGINT(ms) | 创建时间 | |
| payTime | BIGINT(ms) | 支付时间 | |
| orderCreateTime | BIGINT(ms) | 订单创建时间 | |

---

## 3. 优惠体系详解

### 3.1 四大优惠类型

| 类型 | promotionType | 管理页面 | 审批机制 | 数据量 |
|------|-------------|---------|---------|--------|
| **组合优惠** | 1 | /product/course-combination | 模板化，无需审批 | 147 模板 |
| **优惠券** | 2 | /product/course-concession | 需申请审批 | 2 模板, 6 申请 |
| **优惠码** | 3 | /product/code-list | 码制发放 | - |
| **调价申请** | 4 | /product/adjust-list | 需审批（多级） | - |
| **钱包抵扣** | 6 | - | 自动抵扣 | - |

### 3.2 组合优惠 (promotion_course_combination)

| 字段名 | 类型 | 说明 |
|--------|------|------|
| id | INT | 组合ID |
| name | VARCHAR | 名称，如 "029南朗-26暑30+26秋30" |
| description | VARCHAR | 描述 |
| startDate | DATE | 生效开始日期 |
| endDate | DATE | 生效结束日期 |
| allowParallel | BOOLEAN | 是否允许叠加 |
| skuIds | JSON(Array) | 关联的 SKU ID 列表 |
| skuPrice | JSON(Array) | 每个 SKU 的价格明细 |
| deptList | JSON(Array) | 适用校区列表 |
| commonUse | BOOLEAN | 是否全校区通用 |

**skuPrice 子结构**:
```json
{
  "skuId": "244",
  "spuId": "663",
  "skuName": "30课时",
  "spuName": "2026暑英文戏剧课程",
  "originPrice": "3098",
  "discountPrice": "2198",  // 组合优惠后的价格
  "price": "3098",
  "count": "1"
}
```

### 3.3 优惠券 (promotion_course_concession)

| 字段名 | 类型 | 说明 |
|--------|------|------|
| id | INT | 优惠券模板ID |
| name | VARCHAR | 名称 |
| concessionType | INT | 1=满减, 2=折扣 |
| fullAmount | INT(元) | 满足金额 |
| fullPeriod | INT | 满足课时 |
| deductAmount | INT(元) | 减免金额 |
| discount | DECIMAL | 折扣率 |
| lifespanType | INT | 1=固定日期, 2=领取后N天 |
| startDate/endDate | DATE | 有效期 |
| deptIds | JSON(Array) | 适用校区 |
| allowParallel | BOOLEAN | 是否允许叠加 |

### 3.4 调价申请 (order_adjust_price)

**类型枚举** (order_adjust_price_type):
| 值 | 说明 | 审批层级 |
|----|------|---------|
| 1 | 董事长--员工优惠 | 董事长 |
| 2 | 董事长--公立学校老师优惠 | 董事长 |
| 3 | 董事长--公关对象优惠 | 董事长 |
| 4 | 区域校长--转介绍券 | 区域校长 |
| 5 | 区域校长--地推活动 | 区域校长 |
| 6 | 区域校长--补差价 | 区域校长 |
| 7 | 区域校长--二胎政策or家庭共用 | 区域校长 |
| 8 | 区域校长--其他活动优惠 | 区域校长 |
| 9-12 | 区域校长--二/三/四/五重优惠 | 区域校长 |

**审批状态**: 0=待审核, 1=已通过, 2=未通过, 3=已取消, 4=失效

---

## 4. 支付体系详解

### 4.1 支付渠道

系统支持以下支付渠道 (pay_channel_code):

| 编码 | 名称 | 场景 |
|------|------|------|
| mock | 监管平台(mock) | 测试环境 |
| supervise | 第三方监管平台 | **主要使用** |
| wx_pub | 微信公众号支付 | |
| wx_lite | 微信小程序支付 | |
| wx_native | 微信扫码支付 | |
| wx_app | 微信App支付 | |
| wx_bar | 微信条码支付 | |
| alipay_pc | 支付宝PC支付 | |
| alipay_wap | 支付宝Wap支付 | |
| alipay_app | 支付宝App支付 | |
| alipay_bar | 支付宝条码支付 | |
| alipay_qr | 支付宝扫码支付 | |

### 4.2 第三方监管平台 (pay_platform)

这是教育行业特有的资金监管需求。系统中有 64 种支付平台配置：

- 每个校区编号对应多个平台渠道（如 026=珠海香洲校区）
- 渠道类型：微信(WX)、支付宝(ZFB)、平安银行(PA)、中信银行(ZX)、粤预付(YYF)、全国监管平台(QG)
- 特殊渠道：POS机收款(POSSK)、混合渠道(HHQDZF)、待分配(DFP)、系统校对(XXJD001)

### 4.3 校区-支付应用映射

每个校区绑定特定的支付应用（对应不同的公司法人主体）。通过 `pay_campus_app` 表管理。

### 4.4 支付回调流程

1. 创建 trade_order → 生成 pay_order
2. 用户选择支付渠道 → 创建支付扩展(pay_extension)
3. 支付完成 → 渠道回调通知
4. 回调 URL: `http://127.0.0.1:48080/app-api/trade/order/update-paid`
5. 更新 pay_order.status → 更新 trade_order.payStatus

---

## 5. 成交办理与合同流程

### 5.1 成交状态流转 (achievementStatus)

```
hold(待办理) → done(已办理) → finish2/finish3(预收款转收入)
                ↘ wrong(已办作废)
hold → hold--wrong(待办理-已办作废)
```

| 状态 | 说明 | 业务含义 |
|------|------|---------|
| hold | 待办理 | 订单已支付，等待成交办理 |
| done | 已办理 | 成交已确认 |
| finish2 | 预收款转缴费当天就算-课耗收入 | 收入确认方式A |
| finish3 | 预收款转延迟半年后算-课耗收入 | 收入确认方式B |
| wrong | 已办理-已办作废订单 | 订单作废 |
| hold--wrong | 待办理-已办作废订单 | 待办理状态下作废 |

### 5.2 成交标签 (order_achievement_tag)

每个订单可打多个成交标签：

| 标签类型 | 说明 |
|---------|------|
| 1-阶段标签 | 学生所处阶段 |
| 2-1999转化 | 是否转化 |
| 3-续费标签 | 续费标识 |
| 4-第三方平台 | 是否第三方 |
| 6-性质 | 订单性质 |
| 7-是否算业绩 | 业绩统计 |
| 8-是否业绩摊分 | 摊分标识 |
| 20-统计时间 | 统计归属时间 |
| 30-备注二 | 备注 |
| 31-收入统计备注 | 收入统计用 |
| 40-使用第三方缘由 | 第三方原因 |

### 5.3 合同生成

1. 订单支付成功后触发合同生成
2. 每个 orderItem 生成一份独立合同
3. 合同包含电子签名（买方签名 + 代表签名）
4. 合同数据存储在 formData JSON 字段中
5. 合同状态：1=已生成 → 2=已发送 → [3=已作废 | 4=已弃用]

---

## 6. 课时调整机制

### 6.1 调整类型 (class_hour_adjust_type)

| 值 | 说明 |
|----|------|
| 1 | 增加课时数&学费 |
| 2 | 减少课时数&学费情况A |
| 3 | 减少课时数&学费情况B |
| 4 | 减少课时数&学费情况C |
| 5 | 减少课时数&学费情况D |
| 6 | 减少课时数&学费情况X |
| 7 | 增加or减少-预收款-课时&学费 |

### 6.2 调整方式 (class_hour_adjust_way)

| 编码 | 说明 |
|------|------|
| F1 | ①手动修正-作废订单（订单校区） |
| F2 | ②手动修正-课时调整（实时校区） |
| F3 | ③批量修正-后台处理（实时校区） |
| F4 | ④手动修正-矫正退款 |
| F5 | ⑤手动修正-转课转出（实时校区） |
| F6 | ⑥手动修正-转课转入（实时校区） |
| F8 | ⑧手动修正-内部转移（实时校区）[已停用] |

### 6.3 审核状态 (class_hour_adjust_check_status)

1=待审核 → 2=审核通过 / 3=已驳回 / 4=已取消 / 5=自动处理 / 6=已撤回

---

## 7. 时间与季度体系

### 7.1 课程季度 (course_season)

格式：`{年份}_{季度}` 如 `2026_spring`
季度：winter(寒), spring(春), summer(暑), autumn(秋), Y(全年)

### 7.2 课程时段 (class_time_period)

分两大类：
- **春秋时段(CQSD)**: 周末+工作日傍晚，20个时段
- **寒暑时段(HSSD)**: 全天候，12个时段

每个时段 1.5 小时（如 08:30-10:00）。

---

## 8. API 路由汇总

| 模块 | API | 说明 |
|------|-----|------|
| **订单** | GET /trade/order/page | 订单列表 |
| | GET /trade/order/get-detail?id= | 订单详情 |
| | GET /trade/order/summary | 订单统计 |
| **订单合同** | GET /trade/order-agreement/page | 合同列表 |
| **优惠记录** | GET /trade/order-discount-log/page | 优惠使用记录 |
| **支付** | GET /pay/order/page | 支付订单列表 |
| | GET /pay/order/get-detail?id= | 支付订单详情 |
| | GET /pay/refund/page | 退款订单列表 |
| | GET /pay/app/list | 支付应用列表 |
| | GET /pay/app/list-all-simple | 支付应用简单列表 |
| | GET /pay/campus-app/page | 校区支付应用 |
| | GET /pay/channel/get-enable-code-list | 支付渠道列表 |
| **课程** | GET /product/spu/page | 课程SPU列表 |
| | GET /product/spu/get-detail?id= | 课程详情含SKU |
| | GET /product/spu/get-count | SPU按状态计数 |
| | GET /product/category/list | 课程分类树 |
| **优惠管理** | GET /promotion/course-combination/page | 组合优惠列表 |
| | GET /promotion/course-concession/page | 优惠券列表 |
| | GET /promotion/course-concession-plan/page | 优惠券申请 |

---

## 9. 关键设计观察与重构建议

### 9.1 好的设计
1. **SPU/SKU 模型**: 商城框架的课程建模方式灵活，支持多规格
2. **优惠体系分层**: 组合优惠、优惠券、优惠码、调价申请四类清晰分离
3. **合同电子化**: 合同数据结构化存储，支持电子签名
4. **支付与业务解耦**: pay_order 与 trade_order 分离

### 9.2 需要改进的设计
1. **金额单位不一致**: trade_order 用分(INT)，但 order_discount_log 的 beforePrice/discountPrice 用元(INT)
2. **物流字段冗余**: 商城的物流字段（deliveryType、logisticsNo 等）在教育场景下无用但仍保留
3. **支付平台硬编码**: 64 种 pay_platform 通过字典维护，应改为独立配置表
4. **合同 formData 过大**: 所有合同数据存在一个 JSON 字段中，无法高效查询
5. **季度数据膨胀**: course_season 字典已预建到 2033 年且无法动态生成
6. **成交标签设计混乱**: order_achievement_tag 字典中存在大量重复项（每个值出现两次）
7. **课时调整流程复杂**: 7 种调整类型 + 7 种调整方式的组合过于复杂
8. **缺少订单-合同级联约束**: 合同表 status 变更与订单状态无自动联动机制

### 9.3 数据规模参考
- 订单: 19,273 条
- 支付订单: 19,306 条
- 合同: 615 条
- 组合优惠模板: 147 条
- 优惠记录: 4,729 条
- 课程SPU: 70 条
- 课程分类: ~20 条
- 校区支付应用: 18 条
- 退款订单: 2 条（仅测试数据）
