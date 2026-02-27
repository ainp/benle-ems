# 数据模型推测文档：交易订单与支付体系

## 1. 表结构推测

### 1.1 trade_order（交易订单表）

| Field Name | Type | Description | Validation Rules |
|-----------|------|-------------|-----------------|
| id | BIGINT (PK) | 订单ID | 自增，NOT NULL |
| no | VARCHAR(32) | 订单编号 | NOT NULL, UNIQUE; 格式: o+yyyyMMddHHmmss+序号 |
| type | INT | 订单类型 | NOT NULL, 默认0; 0=普通,1=秒杀,2=拼团,3=砍价 |
| terminal | INT | 终端来源 | NOT NULL; 15=PC管理端 |
| user_id | BIGINT (FK) | 家长用户ID | NOT NULL, → system_users.id |
| leads_id | BIGINT (FK) | 线索ID | NOT NULL, → marketing_leads.id |
| dept_id | BIGINT (FK) | 校区ID | NOT NULL, → system_dept.id |
| student_id | BIGINT (FK) | 学生ID | NOT NULL, → student_info.id |
| seller_id | BIGINT (FK) | 销售人员ID | NOT NULL, → system_users.id |
| seller_name | VARCHAR(100) | 销售人员名称 | NOT NULL |
| user_ip | VARCHAR(50) | 用户IP | 默认 "0.0.0.0" |
| user_remark | VARCHAR(500) | 用户备注 | 可空 |
| status | INT | 订单状态 | NOT NULL, 默认0; 0=待支付,10=已支付,30=已完成,40=已取消 |
| product_count | INT | 商品数量 | NOT NULL |
| finish_time | DATETIME | 完成时间 | 可空 |
| cancel_time | DATETIME | 取消时间 | 可空 |
| cancel_type | INT | 取消类型 | 可空 |
| remark | VARCHAR(500) | 后台备注 | 可空 |
| pay_order_id | BIGINT (FK) | 支付订单ID | 可空, → pay_order.id |
| pay_status | BIT(1) | 是否已支付 | NOT NULL, 默认0 |
| pay_time | DATETIME | 支付时间 | 可空 |
| pay_channel_code | VARCHAR(32) | 支付渠道编码 | 可空 |
| total_price | INT | 商品原价合计(分) | NOT NULL |
| discount_price | INT | 活动折扣(分) | NOT NULL, 默认0 |
| delivery_price | INT | 配送费(分) | NOT NULL, 默认0 |
| adjust_price | INT | 调价金额(分,负数=减价) | NOT NULL, 默认0 |
| material_price | INT | 教材费(分) | NOT NULL, 默认0 |
| activity_price | INT | 活动优惠(分) | NOT NULL, 默认0 |
| pay_price | INT | 实付金额(分) | NOT NULL |
| refund_price | INT | 已退款金额(分) | NOT NULL, 默认0 |
| coupon_id | BIGINT | 优惠券ID | 可空 |
| coupon_price | INT | 优惠券金额(分) | NOT NULL, 默认0 |
| point_price | INT | 积分抵扣(分) | NOT NULL, 默认0 |
| vip_price | INT | VIP优惠(分) | NOT NULL, 默认0 |
| delivery_type | INT | 交付类型 | NOT NULL, 默认2 |
| pick_up_store_id | BIGINT | 自提门店ID | 可空 |
| pick_up_verify_code | INT | 自提验证码 | 可空 |
| after_sale_status | INT | 售后状态 | 可空 |
| brokerage_user_id | BIGINT | 推广员用户ID | 可空 |
| achievement_status | VARCHAR(20) | 成交办理状态 | 默认 'hold'; hold/done/finish2/finish3/wrong/hold--wrong |
| statistics_time | DATETIME | 统计时间 | 可空 |
| creator | VARCHAR(64) | 创建者 | NOT NULL |
| create_time | DATETIME | 创建时间 | NOT NULL |
| updater | VARCHAR(64) | 更新者 | NOT NULL |
| update_time | DATETIME | 更新时间 | NOT NULL |
| deleted | BIT(1) | 软删除 | NOT NULL, 默认0 |
| tenant_id | BIGINT | 租户ID | NOT NULL, 默认0 |

**索引推测**:
- PRIMARY KEY (id)
- UNIQUE INDEX uk_no (no)
- INDEX idx_user_id (user_id)
- INDEX idx_student_id (student_id)
- INDEX idx_dept_id (dept_id)
- INDEX idx_status (status)
- INDEX idx_create_time (create_time)
- INDEX idx_pay_status (pay_status)

---

### 1.2 trade_order_item（订单项表）

| Field Name | Type | Description | Validation Rules |
|-----------|------|-------------|-----------------|
| id | BIGINT (PK) | 订单项ID | 自增 |
| user_id | BIGINT (FK) | 用户ID | NOT NULL |
| order_id | BIGINT (FK) | 订单ID | NOT NULL, → trade_order.id |
| spu_id | BIGINT (FK) | 课程SPU ID | NOT NULL, → product_spu.id |
| spu_name | VARCHAR(200) | 课程名称 | NOT NULL |
| name | VARCHAR(200) | 商品名称 | NOT NULL |
| sku_id | BIGINT (FK) | SKU ID | NOT NULL, → product_sku.id |
| pic_url | VARCHAR(500) | 商品图片 | 可空 |
| count | INT | 数量 | NOT NULL, 默认1 |
| period | INT | 课时数 | NOT NULL |
| price | INT | 原价(分) | NOT NULL |
| discount_price | INT | 折扣金额(分) | NOT NULL, 默认0 |
| material_price | INT | 教材费(分) | NOT NULL, 默认0 |
| activity_price | INT | 活动优惠(分) | NOT NULL, 默认0 |
| adjust_price | INT | 调价总优惠(分) | NOT NULL, 默认0 |
| combination_discount_price | INT | 组合优惠(分) | NOT NULL, 默认0 |
| concession_discount_price | INT | 优惠券(分) | NOT NULL, 默认0 |
| code_discount_price | INT | 优惠码(分) | NOT NULL, 默认0 |
| adjust_discount_price | INT | 调价申请(分) | NOT NULL, 默认0 |
| wallet_discount_price | INT | 钱包抵扣(分) | NOT NULL, 默认0 |
| material_discount_price | INT | 教材优惠(分) | NOT NULL, 默认0 |
| pay_price | INT | 实付金额(分) | NOT NULL |
| order_part_price | INT | 分单金额(分) | 可空 |
| order_divide_price | INT | 分成金额(分) | 可空 |
| after_sale_status | INT | 售后状态 | NOT NULL, 默认0; 0=未售后,1=售后中,2=已退款 |
| properties | JSON | SKU规格属性 | 可空 |
| creator | VARCHAR(64) | 创建者 | NOT NULL |
| create_time | DATETIME | 创建时间 | NOT NULL |
| updater | VARCHAR(64) | 更新者 | NOT NULL |
| update_time | DATETIME | 更新时间 | NOT NULL |
| deleted | BIT(1) | 软删除 | NOT NULL, 默认0 |
| tenant_id | BIGINT | 租户ID | NOT NULL |

---

### 1.3 product_spu（课程SPU表）

| Field Name | Type | Description | Validation Rules |
|-----------|------|-------------|-----------------|
| id | BIGINT (PK) | SPU ID | 自增 |
| name | VARCHAR(200) | 课程名称 | NOT NULL |
| keyword | VARCHAR(200) | 关键词 | 可空 |
| introduction | VARCHAR(500) | 简介 | 可空 |
| description | TEXT | 详情(HTML) | 可空 |
| category_id | BIGINT (FK) | 分类ID | NOT NULL, → product_category.id |
| brand_id | BIGINT (FK) | 品牌ID | NOT NULL |
| pic_url | VARCHAR(500) | 主图 | 可空 |
| slider_pic_urls | JSON | 轮播图 | 可空 |
| video_url | VARCHAR(500) | 视频 | 可空 |
| unit | INT | 单位 | NOT NULL; 1=课时 |
| period_type | INT | 课时类型 | NOT NULL, 默认1 |
| sort | INT | 排序 | NOT NULL, 默认0 |
| spec_type | BIT(1) | 是否多规格 | NOT NULL |
| season_tag | VARCHAR(20) | 季度标签 | NOT NULL; 格式: yyyy_season |
| status | INT | 状态 | NOT NULL; -1=回收站,0=仓库中,1=销售中 |
| price | INT | 最低价(分) | NOT NULL |
| market_price | INT | 市场价(分) | NOT NULL |
| cost_price | INT | 成本价(分) | NOT NULL |
| stock | INT | 库存(总课时) | NOT NULL |
| sales_count | INT | 销量 | NOT NULL, 默认0 |
| browse_count | INT | 浏览量 | NOT NULL, 默认0 |
| virtual_sales_count | INT | 虚拟销量 | NOT NULL, 默认0 |
| give_integral | INT | 赠送积分 | NOT NULL, 默认0 |
| delivery_template_id | BIGINT | 配送模板ID | 可空 |
| sub_commission_type | BIT(1) | 分佣类型 | NOT NULL, 默认0 |
| creator | VARCHAR(64) | 创建者 | NOT NULL |
| create_time | DATETIME | 创建时间 | NOT NULL |
| updater | VARCHAR(64) | 更新者 | NOT NULL |
| update_time | DATETIME | 更新时间 | NOT NULL |
| deleted | BIT(1) | 软删除 | NOT NULL, 默认0 |
| tenant_id | BIGINT | 租户ID | NOT NULL |

---

### 1.4 product_sku（课程SKU表 — 推测）

| Field Name | Type | Description | Validation Rules |
|-----------|------|-------------|-----------------|
| id | BIGINT (PK) | SKU ID | 自增 |
| spu_id | BIGINT (FK) | 所属SPU | NOT NULL, → product_spu.id |
| price | INT | 价格(分) | NOT NULL |
| market_price | INT | 市场价(分) | NOT NULL |
| cost_price | INT | 成本价(分) | NOT NULL |
| stock | INT | 库存 | NOT NULL |
| period | INT | 课时数 | NOT NULL |
| material_price | INT | 教材费(分) | NOT NULL, 默认0 |
| properties | JSON | 规格属性 | 可空 |
| pic_url | VARCHAR(500) | SKU图片 | 可空 |
| bar_code | VARCHAR(64) | 条码 | 可空 |
| weight | DECIMAL | 重量 | 可空 |
| volume | DECIMAL | 体积 | 可空 |
| creator | VARCHAR(64) | 创建者 | NOT NULL |
| create_time | DATETIME | 创建时间 | NOT NULL |
| deleted | BIT(1) | 软删除 | NOT NULL, 默认0 |
| tenant_id | BIGINT | 租户ID | NOT NULL |

---

### 1.5 product_category（课程分类表）

| Field Name | Type | Description | Validation Rules |
|-----------|------|-------------|-----------------|
| id | BIGINT (PK) | 分类ID | 自增 |
| parent_id | BIGINT | 父分类ID | NOT NULL, 默认0 |
| name | VARCHAR(100) | 分类名称 | NOT NULL |
| pic_url | VARCHAR(500) | 分类图片 | 可空 |
| big_pic_url | VARCHAR(500) | 大图 | 可空 |
| sort | INT | 排序 | NOT NULL, 默认0 |
| status | INT | 状态 | NOT NULL; 0=正常,1=停用 |
| allow_third_pay | BIT(1) | 允许第三方支付 | NOT NULL, 默认1 |
| allow_receipt | BIT(1) | 允许生成收据 | NOT NULL, 默认1 |
| allow_agreement | BIT(1) | 允许生成合同 | NOT NULL, 默认1 |
| creator | VARCHAR(64) | 创建者 | NOT NULL |
| create_time | DATETIME | 创建时间 | NOT NULL |
| deleted | BIT(1) | 软删除 | NOT NULL, 默认0 |
| tenant_id | BIGINT | 租户ID | NOT NULL |

---

### 1.6 pay_order（支付订单表）

| Field Name | Type | Description | Validation Rules |
|-----------|------|-------------|-----------------|
| id | BIGINT (PK) | 支付订单ID | 自增 |
| no | VARCHAR(32) | 支付单号 | NOT NULL, UNIQUE; 格式: P+yyyyMMddHHmmss+序号 |
| app_id | BIGINT (FK) | 支付应用ID | NOT NULL, → pay_app.id |
| channel_id | BIGINT (FK) | 支付渠道ID | 可空, → pay_channel.id |
| channel_code | VARCHAR(32) | 渠道编码 | 可空 |
| merchant_order_id | VARCHAR(64) | 商户订单号(=trade_order.id) | NOT NULL |
| subject | VARCHAR(200) | 商品标题 | NOT NULL |
| body | VARCHAR(500) | 商品描述 | NOT NULL |
| notify_url | VARCHAR(500) | 回调通知URL | NOT NULL |
| price | INT | 支付金额(分) | NOT NULL |
| channel_fee_rate | DECIMAL(5,2) | 手续费率 | NOT NULL, 默认0 |
| channel_fee_price | INT | 手续费(分) | NOT NULL, 默认0 |
| status | INT | 状态 | NOT NULL; 0=等待支付,10=支付成功,20=已退款,30=支付关闭 |
| user_ip | VARCHAR(50) | 用户IP | 可空 |
| expire_time | DATETIME | 过期时间 | NOT NULL |
| success_time | DATETIME | 支付成功时间 | 可空 |
| extension_id | BIGINT (FK) | 支付扩展ID | 可空 |
| channel_order_no | VARCHAR(128) | 渠道订单号 | 可空 |
| channel_user_id | VARCHAR(128) | 渠道用户ID | 可空 |
| refund_price | INT | 已退款金额(分) | NOT NULL, 默认0 |
| creator | VARCHAR(64) | 创建者 | NOT NULL |
| create_time | DATETIME | 创建时间 | NOT NULL |
| updater | VARCHAR(64) | 更新者 | NOT NULL |
| update_time | DATETIME | 更新时间 | NOT NULL |
| deleted | BIT(1) | 软删除 | NOT NULL, 默认0 |
| tenant_id | BIGINT | 租户ID | NOT NULL |

---

### 1.7 pay_campus_app（校区支付应用关联表）

| Field Name | Type | Description | Validation Rules |
|-----------|------|-------------|-----------------|
| id | BIGINT (PK) | 主键 | 自增 |
| dept_id | BIGINT (FK) | 校区ID | NOT NULL, → system_dept.id |
| pay_app_id | BIGINT (FK) | 支付应用ID | NOT NULL, → pay_app.id |
| remark | VARCHAR(200) | 备注 | 可空 |
| creator | VARCHAR(64) | 创建者 | NOT NULL |
| create_time | DATETIME | 创建时间 | NOT NULL |
| deleted | BIT(1) | 软删除 | NOT NULL, 默认0 |
| tenant_id | BIGINT | 租户ID | NOT NULL |

---

### 1.8 trade_order_agreement（订单合同表）

| Field Name | Type | Description | Validation Rules |
|-----------|------|-------------|-----------------|
| id | BIGINT (PK) | 合同ID | 自增 |
| user_id | BIGINT (FK) | 用户ID | NOT NULL, → system_users.id |
| student_id | BIGINT (FK) | 学生ID | NOT NULL, → student_info.id |
| order_id | BIGINT (FK) | 订单ID | NOT NULL, → trade_order.id |
| order_item_id | BIGINT (FK) | 订单项ID | NOT NULL, → trade_order_item.id |
| agreement_no | VARCHAR(64) | 合同编号 | NOT NULL, UNIQUE |
| name | VARCHAR(200) | 合同名称 | NOT NULL |
| status | INT | 状态 | NOT NULL; 1=已生成,2=已发送,3=已作废,4=已弃用 |
| form_data | TEXT | 合同表单数据(JSON) | NOT NULL |
| receiver_mail | VARCHAR(200) | 收件邮箱 | 可空 |
| send_status | INT | 发送状态 | NOT NULL, 默认0 |
| sent_time | DATETIME | 发送时间 | 可空 |
| remark | VARCHAR(500) | 备注 | 可空 |
| creator | VARCHAR(64) | 创建者 | NOT NULL |
| create_time | DATETIME | 创建时间 | NOT NULL |
| updater | VARCHAR(64) | 更新者 | NOT NULL |
| update_time | DATETIME | 更新时间 | NOT NULL |
| deleted | BIT(1) | 软删除 | NOT NULL, 默认0 |
| tenant_id | BIGINT | 租户ID | NOT NULL |

---

### 1.9 trade_order_discount_log（订单优惠记录表）

| Field Name | Type | Description | Validation Rules |
|-----------|------|-------------|-----------------|
| id | BIGINT (PK) | 主键 | 自增 |
| dept_id | BIGINT (FK) | 校区ID | NOT NULL |
| user_id | BIGINT (FK) | 用户ID | NOT NULL |
| student_id | BIGINT (FK) | 学生ID | NOT NULL |
| leads_id | BIGINT (FK) | 线索ID | NOT NULL |
| order_id | BIGINT (FK) | 订单ID | NOT NULL, → trade_order.id |
| before_price | INT | 优惠前价格(元) | NOT NULL |
| discount_price | INT | 优惠金额(元) | NOT NULL |
| after_price | INT | 优惠后价格(元) | NOT NULL |
| promotion_type | INT | 优惠类型 | NOT NULL; 1=组合优惠,2=优惠券,3=优惠码,4=调价申请,6=钱包抵扣 |
| content | VARCHAR(500) | 优惠描述 | 可空 |
| combination_id | BIGINT | 组合优惠ID | 可空 |
| concession_id | BIGINT | 优惠券ID | 可空 |
| promotion_code_id | BIGINT | 优惠码ID | 可空 |
| adjust_id | BIGINT | 调价申请ID | 可空 |
| seller_id | BIGINT (FK) | 销售人员ID | NOT NULL |
| seller_name | VARCHAR(100) | 销售名称 | NOT NULL |
| dept_name | VARCHAR(100) | 校区名称 | 可空 |
| student_name | VARCHAR(100) | 学生名称 | 可空 |
| pay_time | DATETIME | 支付时间 | 可空 |
| order_create_time | DATETIME | 订单创建时间 | 可空 |
| creator | VARCHAR(64) | 创建者 | NOT NULL |
| create_time | DATETIME | 创建时间 | NOT NULL |
| deleted | BIT(1) | 软删除 | NOT NULL, 默认0 |
| tenant_id | BIGINT | 租户ID | NOT NULL |

---

### 1.10 promotion_course_combination（组合优惠模板表）

| Field Name | Type | Description | Validation Rules |
|-----------|------|-------------|-----------------|
| id | BIGINT (PK) | 主键 | 自增 |
| name | VARCHAR(200) | 优惠名称 | NOT NULL |
| description | VARCHAR(500) | 优惠描述 | 可空 |
| start_date | DATE | 生效日期 | NOT NULL |
| end_date | DATE | 失效日期 | NOT NULL |
| allow_parallel | BIT(1) | 是否允许叠加 | NOT NULL, 默认0 |
| sku_ids | JSON | 关联SKU列表 | NOT NULL |
| sku_price | JSON | SKU价格明细 | NOT NULL |
| dept_list | JSON | 适用校区列表 | 可空 |
| common_use | BIT(1) | 全校区通用 | NOT NULL, 默认0 |
| creator | VARCHAR(64) | 创建者 | NOT NULL |
| create_time | DATETIME | 创建时间 | NOT NULL |
| deleted | BIT(1) | 软删除 | NOT NULL, 默认0 |
| tenant_id | BIGINT | 租户ID | NOT NULL |

---

## 2. 核心实体关联 ER 图

```mermaid
erDiagram
    TRADE_ORDER ||--o{ TRADE_ORDER_ITEM : "1:N 订单项"
    TRADE_ORDER ||--|| PAY_ORDER : "1:1 支付单"
    TRADE_ORDER ||--o{ TRADE_ORDER_AGREEMENT : "1:N 合同"
    TRADE_ORDER ||--o{ TRADE_ORDER_DISCOUNT_LOG : "1:N 优惠记录"
    TRADE_ORDER }o--|| MARKETING_LEADS : "N:1 线索"
    TRADE_ORDER }o--|| STUDENT_INFO : "N:1 学生"
    TRADE_ORDER }o--|| SYSTEM_DEPT : "N:1 校区"
    TRADE_ORDER }o--|| SYSTEM_USERS : "N:1 销售"

    TRADE_ORDER_ITEM }o--|| PRODUCT_SPU : "N:1 课程SPU"
    TRADE_ORDER_ITEM }o--|| PRODUCT_SKU : "N:1 课程SKU"

    PRODUCT_SPU ||--o{ PRODUCT_SKU : "1:N SKU规格"
    PRODUCT_SPU }o--|| PRODUCT_CATEGORY : "N:1 分类"

    PRODUCT_CATEGORY ||--o{ PRODUCT_CATEGORY : "自引用 parentId"

    PAY_ORDER }o--|| PAY_APP : "N:1 支付应用"
    PAY_ORDER ||--o{ PAY_REFUND : "1:N 退款"

    PAY_CAMPUS_APP }o--|| SYSTEM_DEPT : "N:1 校区"
    PAY_CAMPUS_APP }o--|| PAY_APP : "N:1 支付应用"

    PROMOTION_COURSE_COMBINATION }o--o{ PRODUCT_SKU : "N:M SKU"
    TRADE_ORDER_DISCOUNT_LOG }o--o| PROMOTION_COURSE_COMBINATION : "N:1 组合优惠"

    TRADE_ORDER {
        bigint id PK
        varchar no "订单编号 o+时间戳"
        int status "0待支付/10已支付/30完成/40取消"
        bigint user_id FK "家长"
        bigint leads_id FK "线索"
        bigint dept_id FK "校区"
        bigint student_id FK "学生"
        bigint seller_id FK "销售"
        bigint pay_order_id FK "支付单"
        varchar pay_channel_code "支付渠道"
        int total_price "原价(分)"
        int adjust_price "调价(分,负数)"
        int material_price "教材费(分)"
        int pay_price "实付(分)"
        varchar achievement_status "成交状态"
    }

    TRADE_ORDER_ITEM {
        bigint id PK
        bigint order_id FK
        bigint spu_id FK "课程SPU"
        bigint sku_id FK "课程SKU"
        int period "课时数"
        int price "原价(分)"
        int combination_discount_price "组合优惠(分)"
        int concession_discount_price "优惠券(分)"
        int code_discount_price "优惠码(分)"
        int adjust_discount_price "调价(分)"
        int wallet_discount_price "钱包(分)"
        int pay_price "实付(分)"
        json properties "SKU规格"
    }

    PRODUCT_SPU {
        bigint id PK
        varchar name "课程名称"
        bigint category_id FK "分类"
        varchar season_tag "季度标签"
        int status "销售状态"
        int price "最低价(分)"
        int stock "库存课时"
    }

    PRODUCT_SKU {
        bigint id PK
        bigint spu_id FK
        int price "价格(分)"
        int period "课时数"
        int material_price "教材费(分)"
        json properties "规格属性"
    }

    PRODUCT_CATEGORY {
        bigint id PK
        bigint parent_id "父分类"
        varchar name "分类名称"
        bit allow_third_pay "允许第三方支付"
        bit allow_receipt "允许收据"
        bit allow_agreement "允许合同"
    }

    PAY_ORDER {
        bigint id PK
        varchar no "支付单号 P+时间戳"
        bigint app_id FK "支付应用"
        varchar channel_code "支付渠道"
        int price "金额(分)"
        int status "0等待/10成功/20退款/30关闭"
        varchar channel_order_no "渠道单号"
    }

    PAY_APP {
        bigint id PK
        varchar name "应用名称"
        int status "状态"
    }

    PAY_CAMPUS_APP {
        bigint id PK
        bigint dept_id FK "校区"
        bigint pay_app_id FK "支付应用"
        varchar remark "公司编码"
    }

    PAY_REFUND {
        bigint id PK
        varchar no "退款单号 R+时间戳"
        bigint order_id FK "支付订单"
        int status "0等待/10成功/20失败"
        int refund_price "退款金额(分)"
        varchar reason "退款原因"
    }

    TRADE_ORDER_AGREEMENT {
        bigint id PK
        bigint order_id FK
        bigint order_item_id FK
        varchar agreement_no "合同编号"
        varchar name "合同名称"
        int status "1生成/2发送/3作废/4弃用"
        text form_data "合同数据JSON"
    }

    TRADE_ORDER_DISCOUNT_LOG {
        bigint id PK
        bigint order_id FK
        int before_price "优惠前(元)"
        int discount_price "优惠额(元)"
        int after_price "优惠后(元)"
        int promotion_type "1组合/2券/3码/4调价/6钱包"
    }

    PROMOTION_COURSE_COMBINATION {
        bigint id PK
        varchar name "优惠名称"
        date start_date "生效日期"
        date end_date "失效日期"
        json sku_ids "关联SKU"
        json sku_price "价格明细"
        json dept_list "适用校区"
    }
```

---

## 3. 价格计算规则

### 3.1 订单层级

```
payPrice = totalPrice + materialPrice - discountPrice + adjustPrice(负数) - couponPrice - activityPrice
```

### 3.2 订单项层级

```
adjustPrice = combinationDiscountPrice + concessionDiscountPrice + codeDiscountPrice
             + adjustDiscountPrice + walletDiscountPrice + materialDiscountPrice

payPrice = price + materialPrice - adjustPrice
```

### 3.3 优惠叠加优先级（推测）

1. 组合优惠 (combination) — 模板化，买多课时包组合享折扣
2. 优惠券 (concession) — 满减/折扣券
3. 优惠码 (code) — 兑换码
4. 调价申请 (adjust) — 董事长/校长特批
5. 钱包抵扣 (wallet) — 预存余额
6. 教材优惠 (material) — 教材费减免
