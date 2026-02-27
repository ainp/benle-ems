# 全局数据模型推演文档（Phase 1 任务 4.4）

> 产出时间：2026-02-27
> 覆盖范围：任务 4.1（线索与学生） + 任务 4.2（订单与支付） + 任务 4.3（教务执行）
> 置信度说明：🟢=API数据直接验证 🟡=字段命名推断 🔴=纯推测

---

## 1. 实体清单总览

共发现 **26 张业务表**，按模块分组如下：

| # | 模块 | 表名 | 记录数 | 置信度 | 核心 API |
|---|------|------|--------|--------|----------|
| **A. 系统基础** | | | | | |
| 1 | 系统 | system_dept | 8+ 校区 | 🟢 | `system/dept/list-all-simple` |
| 2 | 系统 | system_users | 200+ | 🟢 | `system/user/page` |
| 3 | 系统 | system_dict_data | 186 类型 | 🟢 | `system/dict-data/list-all-simple` |
| **B. 营销与学生** | | | | | |
| 4 | 营销 | marketing_leads | 未统计 | 🟢 | `marketing/leads/page` |
| 5 | 学生 | student_info | 未统计 | 🟢 | `student/info/page` |
| 6 | 学生 | student_tag | 未统计 | 🟡 | 内嵌于学生详情 |
| 7 | 营销 | leads_referral | 未统计 | 🟡 | 内嵌于线索详情 |
| **C. 商品与课程** | | | | | |
| 8 | 商品 | product_spu | 未统计 | 🟢 | `product/spu/list-all-simple` |
| 9 | 商品 | product_sku | 未统计 | 🟡 | 内嵌于 SPU 详情 |
| 10 | 商品 | product_category | 6+ | 🟢 | `product/category/list` |
| **D. 交易与支付** | | | | | |
| 11 | 交易 | trade_order | 19,273 | 🟢 | `trade/order/page` |
| 12 | 交易 | trade_order_item | ≈19,273 | 🟢 | 内嵌于订单详情 |
| 13 | 交易 | trade_order_agreement | 615 | 🟢 | `student/agreement/page` |
| 14 | 交易 | trade_order_discount_log | 4,729 | 🟢 | `trade/order/discount-log/page` |
| 15 | 支付 | pay_order | 19,306 | 🟢 | `pay/order/page` |
| 16 | 支付 | pay_campus_app | 18 | 🟢 | `pay/campus-app/page` |
| 17 | 支付 | pay_app | 未统计 | 🟡 | 被 pay_order 引用 |
| 18 | 支付 | pay_refund | 2（测试） | 🟢 | `pay/refund/page` |
| 19 | 促销 | promotion_course_combination | 147 | 🟢 | `promotion/course-combination/page` |
| **E. 教务执行** | | | | | |
| 20 | 教务 | classes_info | 未统计 | 🟢 | `classes/info/page` |
| 21 | 教务 | classroom_info | 未统计 | 🟢 | 内嵌于排课详情 |
| 22 | 教务 | classes_schedule | 2,130 | 🟢 | `classes/schedule/page/detail` |
| 23 | 教务 | classes_attendance | 577+(请假) | 🟢 | `classes/attendance/page/detail` |
| 24 | 教务 | classes_remedial | 未统计 | 🟢 | `classes/remedial/page/detail` |
| 25 | 教务 | classes_homework | 941 | 🟢 | `classes/homework/page` |
| **F. 学生课时** | | | | | |
| 26 | 课时 | student_class_hour | 未统计 | 🟡 | `student/class-hour/page` |
| 27 | 课时 | student_class_hour_adjust | 16,131 | 🟢 | `student/class-hour-adjust/page` |

---

## 2. 全局 ER 关系图

```mermaid
erDiagram
    %% ========================================
    %% A. 系统基础
    %% ========================================
    SYSTEM_DEPT ||--o{ SYSTEM_DEPT : "自引用 parentId"
    SYSTEM_USERS }o--|| SYSTEM_DEPT : "N:1 所属部门"

    %% ========================================
    %% B. 营销与学生
    %% ========================================
    MARKETING_LEADS ||--|| STUDENT_INFO : "1:1 创建线索同步创建学生"
    MARKETING_LEADS }o--|| SYSTEM_DEPT : "N:1 所属校区"
    MARKETING_LEADS }o--|| SYSTEM_USERS : "N:1 课程顾问"
    MARKETING_LEADS ||--o{ LEADS_REFERRAL : "1:N 转介绍"
    STUDENT_INFO ||--o{ STUDENT_TAG : "1:N 标签"
    STUDENT_INFO }o--|| SYSTEM_USERS : "N:1 家长账号"

    %% ========================================
    %% C. 商品与课程
    %% ========================================
    PRODUCT_CATEGORY ||--o{ PRODUCT_CATEGORY : "自引用 parentId"
    PRODUCT_SPU }o--|| PRODUCT_CATEGORY : "N:1 课程分类"
    PRODUCT_SPU ||--o{ PRODUCT_SKU : "1:N 课时规格"

    %% ========================================
    %% D. 交易与支付
    %% ========================================
    TRADE_ORDER ||--o{ TRADE_ORDER_ITEM : "1:N 订单项"
    TRADE_ORDER ||--|| PAY_ORDER : "1:1 支付单"
    TRADE_ORDER ||--o{ TRADE_ORDER_AGREEMENT : "1:N 合同"
    TRADE_ORDER ||--o{ TRADE_ORDER_DISCOUNT_LOG : "1:N 优惠记录"
    TRADE_ORDER }o--|| MARKETING_LEADS : "N:1 来源线索"
    TRADE_ORDER }o--|| STUDENT_INFO : "N:1 学生"
    TRADE_ORDER }o--|| SYSTEM_DEPT : "N:1 校区"
    TRADE_ORDER }o--|| SYSTEM_USERS : "N:1 销售人员"
    TRADE_ORDER_ITEM }o--|| PRODUCT_SPU : "N:1 课程SPU"
    TRADE_ORDER_ITEM }o--|| PRODUCT_SKU : "N:1 课时SKU"
    PAY_ORDER }o--|| PAY_APP : "N:1 支付应用"
    PAY_CAMPUS_APP }o--|| SYSTEM_DEPT : "N:1 校区"
    PAY_CAMPUS_APP }o--|| PAY_APP : "N:1 支付应用"
    PROMOTION_COURSE_COMBINATION }o--o{ PRODUCT_SKU : "N:M 关联SKU"

    %% ========================================
    %% E. 教务执行
    %% ========================================
    CLASSES_INFO }o--|| SYSTEM_DEPT : "N:1 校区"
    CLASSES_INFO }o--|| PRODUCT_SPU : "N:1 课程"
    CLASSES_INFO }o--|| PRODUCT_CATEGORY : "N:1 课程分类"
    CLASSES_INFO }o--|| CLASSROOM_INFO : "N:1 默认教室"
    CLASSROOM_INFO }o--|| SYSTEM_DEPT : "N:1 校区"
    CLASSES_INFO ||--o{ CLASSES_SCHEDULE : "1:N 排课"
    CLASSES_SCHEDULE }o--|| SYSTEM_USERS : "N:1 授课教师"
    CLASSES_SCHEDULE }o--|| CLASSROOM_INFO : "N:1 上课教室"
    CLASSES_SCHEDULE ||--o{ CLASSES_ATTENDANCE : "1:N 考勤"
    CLASSES_SCHEDULE ||--o{ CLASSES_HOMEWORK : "1:N 作业"
    CLASSES_SCHEDULE ||--o{ CLASSES_REMEDIAL : "1:N 补课安排"
    CLASSES_ATTENDANCE }o--|| STUDENT_INFO : "N:1 学生"
    CLASSES_ATTENDANCE ||--o{ CLASSES_REMEDIAL : "1:N 缺勤→补课"
    CLASSES_REMEDIAL }o--|| STUDENT_INFO : "N:1 学生"

    %% ========================================
    %% F. 学生课时（桥接交易与教务）
    %% ========================================
    STUDENT_CLASS_HOUR }o--|| STUDENT_INFO : "N:1 学生"
    STUDENT_CLASS_HOUR }o--|| MARKETING_LEADS : "N:1 线索"
    STUDENT_CLASS_HOUR }o--|| SYSTEM_DEPT : "N:1 校区"
    STUDENT_CLASS_HOUR }o--|| PRODUCT_CATEGORY : "N:1 课程大类"
    STUDENT_CLASS_HOUR_ADJUST }o--|| STUDENT_INFO : "N:1 学生"
    STUDENT_CLASS_HOUR_ADJUST }o--o| STUDENT_CLASS_HOUR : "N:1 课时记录"
    STUDENT_CLASS_HOUR_ADJUST }o--o| TRADE_ORDER : "N:1 关联订单"
    STUDENT_CLASS_HOUR_ADJUST }o--|| SYSTEM_USERS : "N:1 审核人"

    %% ========================================
    %% 实体字段（精简版）
    %% ========================================
    SYSTEM_DEPT {
        bigint id PK
        varchar name
        bigint parent_id
        tinyint status
    }
    SYSTEM_USERS {
        bigint id PK
        varchar nickname
        varchar username
        bigint dept_id FK
    }
    MARKETING_LEADS {
        bigint id PK
        bigint student_id FK
        bigint campus_id FK
        varchar channel
        int follow_up_progress
        bigint sales_user_id FK
    }
    STUDENT_INFO {
        bigint id PK
        bigint user_id FK
        varchar name
        varchar mobile
        tinyint gender
    }
    PRODUCT_SPU {
        bigint id PK
        varchar name
        bigint category_id FK
        varchar season_tag
        int status
        int price
    }
    PRODUCT_SKU {
        bigint id PK
        bigint spu_id FK
        int price
        int period
    }
    PRODUCT_CATEGORY {
        bigint id PK
        varchar name
        bigint parent_id
    }
    TRADE_ORDER {
        bigint id PK
        varchar no
        int status
        bigint student_id FK
        bigint leads_id FK
        bigint dept_id FK
        int pay_price
        varchar achievement_status
    }
    TRADE_ORDER_ITEM {
        bigint id PK
        bigint order_id FK
        bigint spu_id FK
        bigint sku_id FK
        int period
        int pay_price
    }
    PAY_ORDER {
        bigint id PK
        varchar no
        int price
        int status
        varchar channel_code
    }
    TRADE_ORDER_AGREEMENT {
        bigint id PK
        bigint order_id FK
        varchar agreement_no
        int status
        text form_data
    }
    CLASSES_INFO {
        int id PK
        varchar name
        varchar no
        int dept_id FK
        int course_id FK
        int classroom_id FK
        varchar season_tag
        int deduct
        decimal benefit
    }
    CLASSROOM_INFO {
        int id PK
        varchar name
        int dept_id FK
        int max_student
    }
    CLASSES_SCHEDULE {
        int id PK
        int classes_id FK
        varchar no
        date schedule_date
        int teacher_id FK
        int classroom_id FK
        int deduct
        int total_period
    }
    CLASSES_ATTENDANCE {
        int id PK
        int schedule_id FK
        int student_id FK
        int status
        int deduct
        int snap_period_remains
    }
    CLASSES_REMEDIAL {
        int id PK
        int attendance_id FK
        int student_id FK
        int remedial_type
    }
    CLASSES_HOMEWORK {
        int id PK
        int schedule_id FK
        int classes_id FK
        varchar title
        date expiry_date
    }
    STUDENT_CLASS_HOUR {
        int id PK
        int student_id FK
        varchar season_tag
        int period
        int period_remains
        decimal unit_price
    }
    STUDENT_CLASS_HOUR_ADJUST {
        int id PK
        varchar no
        int student_id FK
        int class_hour_id FK
        int adjust_type
        int status
        int operate_period
    }
```

---

## 3. 核心业务流数据流图

### 3.1 完整生命周期

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                           EMS 数据生命周期                                   │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ① 营销获客                     ② 转化成交                                   │
│  ┌──────────────┐              ┌──────────────────────────┐                 │
│  │ marketing    │──创建学生──→│ trade_order              │                 │
│  │ _leads       │             │  ├─ trade_order_item     │                 │
│  │  (线索)      │             │  ├─ trade_order_agreement│                 │
│  └──────┬───────┘             │  └─ pay_order            │                 │
│         │                      └────────────┬─────────────┘                 │
│    ┌────▼────┐                              │                               │
│    │ student │                        支付完成                               │
│    │ _info   │◄─────────────────────────────┤                               │
│    │ (学生)  │                              ▼                               │
│    └────┬────┘                 ③ 成交办理(achievement)                      │
│         │                      ┌──────────────────────┐                     │
│         │                      │ student_class_hour   │                     │
│         │                      │ (课时余额 按学期×科目) │                     │
│         │                      └──────────┬───────────┘                     │
│         │                                 │                                 │
│         │                      ┌──────────▼───────────┐                     │
│         │               ④ 教务执行                                          │
│         │               ┌─────────────────────────────┐                     │
│         │               │ classes_info (班级)          │                     │
│         │               │  └─ classes_schedule (排课)  │                     │
│         │               │      ├─ classes_attendance   │                     │
│         │◄──考勤关联────│      │   (考勤→扣课时)       │                     │
│         │               │      ├─ classes_remedial     │                     │
│         │               │      │   (请假→补课)         │                     │
│         │               │      └─ classes_homework     │                     │
│         │               │          (作业)              │                     │
│         │               └─────────────────────────────┘                     │
│         │                                                                   │
│         │               ⑤ 课时调整                                          │
│         │               ┌─────────────────────────────┐                     │
│         └──课时关联────→│ student_class_hour_adjust   │                     │
│                         │ (转课/退课/增加/减少)        │                     │
│                         │  → 审批流 → 回写课时余额    │                     │
│                         └─────────────────────────────┘                     │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 3.2 课时余额变更来源

```
student_class_hour.period_remains 变更源：

  (+) 购课：trade_order 支付完成 → 成交办理 → 增加课时
  (+) 课时调整增加：student_class_hour_adjust(adjustType=1/7, operatePeriod>0)
  (+) 转课转入：student_class_hour_adjust(adjustGateway=6)
  (-) 上课扣课时：classes_attendance(status=1到课/2迟到) → deduct
  (-) 课时调整减少：student_class_hour_adjust(adjustType=2~7, operatePeriod<0)
  (-) 转课转出：student_class_hour_adjust(adjustGateway=5)
  (0) 请假/缺课：classes_attendance(status=3/4) → deduct=0，不扣课时
```

---

## 4. 跨模块外键关系矩阵

### 4.1 核心实体被引用次数

| 被引用实体 | 被谁引用 | 引用次数 |
|-----------|---------|---------|
| **system_dept** | leads, order, classes, classroom, pay_campus_app, attendance, class_hour, adjust | **8** |
| **system_users** | leads(×6角色), order(seller), schedule(teacher), attendance(teacher), adjust(checker) | **10+** |
| **student_info** | leads, order, agreement, attendance, remedial, class_hour, adjust, discount_log | **8** |
| **marketing_leads** | order, class_hour, adjust | **3** |
| **product_spu** | sku, order_item, classes_info, schedule | **4** |
| **product_category** | spu, classes_info, class_hour | **3** |
| **product_sku** | order_item, combination | **2** |
| **trade_order** | order_item, pay_order, agreement, discount_log, adjust | **5** |
| **classes_info** | schedule, attendance, remedial, homework | **4** |
| **classes_schedule** | attendance, remedial, homework | **3** |
| **classroom_info** | classes_info, schedule, remedial | **3** |

### 4.2 枢纽实体（Hub Entities）

以下实体是系统的"枢纽"，被多个模块交叉引用：

1. **system_dept（校区）**— 全局数据隔离维度，所有业务实体必须关联校区
2. **student_info（学生）**— 从营销到教务的贯穿主线
3. **system_users（用户）**— 承载销售、教师、审核人等多种角色
4. **product_spu/category（课程）**— 连接商品模型与教务模型

---

## 5. 编号规则汇总

| 实体 | 编号字段 | 格式 | 示例 |
|------|---------|------|------|
| trade_order | no | `o` + yyyyMMddHHmmss + seq | o202602261745341 |
| pay_order | no | `P` + yyyyMMddHHmmss + seq | P202602261745342 |
| pay_refund | no | `R` + yyyyMMddHHmmss + seq | R202602261745343 |
| trade_order_agreement | agreement_no | 未知格式 | - |
| classes_info | no | `e` + YYMMDD + seq(2位) | e26012404 |
| classes_schedule | no | 班级编号 + `-` + seq(3位) | e26012404-015 |
| classes_attendance | no | 排课编号 + `-` + studentId | e26012404-015-16357 |
| student_class_hour_adjust | no | `f` + yyyyMMddHHmmss + seq | f202602261751422 |

---

## 6. 公共字段约定

### 6.1 审计字段（所有表通用）

| 字段 | 类型 | 说明 |
|------|------|------|
| creator | VARCHAR(64) | 创建人ID（字符串类型，非 BIGINT） |
| creator_name | VARCHAR(100) | 创建人名称（部分表冗余存储） |
| create_time | BIGINT/DATETIME | 创建时间（混用毫秒时间戳和 DATETIME） |
| updater | VARCHAR(64) | 更新人ID |
| update_time | BIGINT/DATETIME | 更新时间 |
| deleted | BIT(1)/BOOLEAN | 逻辑删除标记 |
| tenant_id | BIGINT | 多租户ID（固定为 1） |

### 6.2 时间字段表示方式

| 表示方式 | 使用场景 | 示例 |
|---------|---------|------|
| BIGINT(ms) | createTime, checkTime, clockInTime 等时间戳 | 1772099508000 |
| [Y,M,D] 数组 | scheduleDate, expiryDate 等日期 | [2026, 2, 10] |
| [H,M] 数组 | startTime, endTime 等时间 | [15, 30] |
| DATETIME | marketing_leads 的日期字段 | "2026-02-27" |

> ⚠️ 时间表示方式不一致是旧系统的技术债。Java 后端使用 LocalDate/LocalTime 序列化为数组，而遗留字段使用 DATETIME。

### 6.3 金额字段单位

| 模块 | 单位 | 说明 |
|------|------|------|
| trade_order / trade_order_item / pay_order | **分（INT）** | 商城标准：300000 = 3000元 |
| trade_order_discount_log | **元（INT）** | ⚠️ 不一致：3000 = 3000元 |
| classes_attendance.deduct_tuition | **元（DECIMAL）** | 教务模块统一用元 |
| student_class_hour / adjust | **元（DECIMAL）** | 课时模块统一用元 |

> ⚠️ 金额单位不一致是重大风险点。交易模块用"分"，教务/课时模块用"元"。

---

## 7. 枚举值全景

### 7.1 状态机汇总

#### 线索跟进进度
```
0=待跟进 → 1=跟进中 → 2=流失中 → 7=已失效
```

#### 订单状态
```
0=待支付 → 10=已支付 → 30=已完成
                    → 40=已取消
```

#### 成交办理状态
```
hold → done → finish2/finish3 (不同收入确认模式)
         → wrong/hold--wrong (异常状态)
```

#### 班级状态
```
1=待开课 → 2=开课中-有座位 → 3=开课中-无座位 → 4=已结课
```

#### 考勤状态
```
0=未点名 → 1=到课(扣课时)
         → 2=迟到(扣课时)
         → 3=请假(不扣) → 安排补课 → 5=已补课
         → 4=缺课(不扣)
```

#### 补课类型
```
1=待补课 → 2=补课待上课 → 7=已补课
                        → 3=单独补课
                        → 6=当月补
         → 8=无须补课
         → 9=不补课
```

#### 课时调整审核
```
1=待审核 → 2=审核通过
         → 3=已驳回
         → 4=已取消
         → 5=自动处理
         → 6=已撤回
```

### 7.2 课时调整类型 × 方式矩阵

| adjustType | 说明 | 常用 adjustGateway |
|------------|------|-------------------|
| 1 | 增加课时数&学费 | F1(作废订单), F2(课时调整) |
| 2 | 减少-情况A | F2, F3(批量) |
| 3 | 减少-情况B | F2 |
| 4 | 减少-情况C | F4(矫正退款) |
| 5 | 减少-情况D | F2 |
| 6 | 减少-情况X | F2 |
| **7** | **预收款增减（最常用）** | **F5(转出), F6(转入)** |

---

## 8. 数据模型设计观察

### 8.1 旧系统设计优点

1. **完整的数据贯穿链**：从线索到课时扣费，全链路可追溯
2. **快照审计机制**：考勤记录保存扣费时刻的余额快照，确保可审计
3. **灵活的多校区隔离**：通过 dept_id 实现数据分区
4. **人脸识别自动考勤**：减少人工操作，提升效率

### 8.2 旧系统设计问题

| # | 问题 | 影响 | 新系统建议 |
|---|------|------|-----------|
| 1 | **金额单位不一致**（分 vs 元） | 计算错误风险 | 全部统一用分（INT），展示时除100 |
| 2 | **时间表示三种格式并存** | 前端解析复杂 | 统一用 ISO 8601 或 Unix 时间戳 |
| 3 | **班级命名嵌入8维信息** | 无法结构化查询 | 使用结构化字段 + 短显示名 |
| 4 | **课时调整7×7矩阵过于复杂** | 难以维护和理解 | 简化为4种操作(增/减/转出/转入) |
| 5 | **补课7种状态语义重叠** | 业务规则模糊 | 简化为3步(待补→已安排→已完成/取消) |
| 6 | **合同数据存单个JSON字段** | 无法结构化查询 | 拆分为独立字段 |
| 7 | **考勤与排课冗余关联** | 数据维护成本高 | 移除冗余嵌套，保留FK |
| 8 | **学生课时无变更日志表** | 余额变化依赖拼接 | 新增 class_hour_log 表 |
| 9 | **creator 是字符串类型** | 与 system_users.id(BIGINT) 不匹配 | 统一为 BIGINT FK |
| 10 | **商城遗留字段** | 配送费/物流等字段无用 | 清理无用字段 |

### 8.3 新系统关键设计决策

1. **统一金额为分（INT）**：所有模块的金额字段统一使用整数（分），避免浮点精度问题
2. **引入课时变更日志**：`class_hour_log(student_id, type, delta, balance_after, ref_id, created_at)`
3. **简化课时调整**：4种操作 + 统一审批流
4. **人脸数据独立存储**：从 student_info 拆出 `student_face` 表
5. **结构化班级信息**：`dept_id + season_tag + course_level + teacher_id + classroom_id + display_name`
6. **统一时间表示**：全部使用 UTC 时间戳或 ISO 8601
7. **移除商城遗留**：清理 delivery_price, pick_up_*, brokerage_* 等无用字段

---

## 9. API 路由全景

### 9.1 按模块分组

| 模块 | 方法 | 路由 | 说明 |
|------|------|------|------|
| **系统** | GET | `/admin-api/system/dept/list-all-simple` | 校区列表 |
| | GET | `/admin-api/system/user/page` | 用户列表 |
| | GET | `/admin-api/system/dict-data/list-all-simple` | 字典数据 |
| | GET | `/admin-api/system/auth/get-permission-info` | 权限+菜单 |
| **营销** | GET | `/admin-api/marketing/leads/page` | 线索列表 |
| | POST | `/admin-api/marketing/leads/create` | 创建线索 |
| | PUT | `/admin-api/marketing/leads/update` | 更新线索 |
| **商品** | GET | `/admin-api/product/spu/list-all-simple` | 课程列表 |
| | GET | `/admin-api/product/category/list` | 分类列表 |
| **交易** | GET | `/admin-api/trade/order/page` | 订单列表 |
| | GET | `/admin-api/trade/order/discount-log/page` | 优惠记录 |
| **支付** | GET | `/admin-api/pay/order/page` | 支付订单 |
| | GET | `/admin-api/pay/campus-app/page` | 校区支付应用 |
| | GET | `/admin-api/pay/refund/page` | 退款订单 |
| **合同** | GET | `/admin-api/student/agreement/page` | 学生合同 |
| **促销** | GET | `/admin-api/promotion/course-combination/page` | 组合优惠 |
| **教务** | GET | `/admin-api/classes/info/page` | 班级列表 |
| | GET | `/admin-api/classes/schedule/page/detail` | 排课详情 |
| | GET | `/admin-api/classes/schedule/page/attendance/tbd` | 待点名 |
| | GET | `/admin-api/classes/schedule/page/attendance/summary` | 已点名 |
| | GET | `/admin-api/classes/attendance/page/detail` | 考勤记录 |
| | GET | `/admin-api/classes/remedial/page/detail` | 补课记录 |
| | GET | `/admin-api/classes/homework/page` | 作业列表 |
| **课时** | GET | `/admin-api/student/class-hour/page` | 学生课时 |
| | GET | `/admin-api/student/class-hour-adjust/page` | 课时调整 |
| **报读** | GET | `/admin-api/student/enroll/page` | 报读列表 |

### 9.2 API 命名规律

```
/admin-api/{module}/{entity}/{action}

module:  system / marketing / product / trade / pay / promotion / classes / student
entity:  leads / order / spu / schedule / attendance / class-hour-adjust / ...
action:  page / create / update / delete / get / list-all-simple / page/detail
```

---

## 10. 详细表结构索引

各表的完整字段定义请参考模块 Schema 文档：

| 模块 | 文档路径 | 包含表 |
|------|---------|--------|
| 营销与学生 | `output/schema/student_leads.md` | marketing_leads, student_info, student_tag, leads_referral, system_dept, system_users |
| 交易与支付 | `output/schema/trade_order.md` | trade_order, trade_order_item, product_spu, product_sku, product_category, pay_order, pay_campus_app, trade_order_agreement, trade_order_discount_log, promotion_course_combination |
| 教务执行 | `output/schema/education.md` | classes_info, classroom_info, classes_schedule, classes_attendance, classes_remedial, student_class_hour, student_class_hour_adjust, classes_homework |
