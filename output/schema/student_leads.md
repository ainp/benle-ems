# 数据模型推测文档：销售线索与学生信息

## 1. 表结构推测

### 1.1 marketing_leads（销售线索表）

| Field Name | Type | Description | Validation Rules |
|-----------|------|-------------|-----------------|
| id | BIGINT (PK) | 线索主键 ID | 自增，NOT NULL |
| student_id | BIGINT (FK) | 关联学生 ID | NOT NULL, → student_info.id |
| user_id | BIGINT (FK) | 关联系统用户 ID（家长） | NOT NULL, → system_users.id |
| intention | VARCHAR(50) | 意向等级 | 可空 |
| follow_up_progress | INT | 跟进进度 | NOT NULL, 默认 0; 枚举: 0=待跟进, 1=跟进中, 2=流失中, 7=已失效 |
| detail | TEXT | 详情描述 | 可空 |
| interest_courses | VARCHAR(500) | 感兴趣课程 | 可空 |
| campus_id | BIGINT (FK) | 校区 ID | NOT NULL, → system_dept.id |
| channel | VARCHAR(20) | 主渠道编码 | NOT NULL; 枚举: RF/CC/TMK/PWI/WI/EX/OL |
| detail_channel | VARCHAR(20) | 细分渠道编码 | 可空; 关联 dict_data.detail_channel |
| custom_channel | VARCHAR(200) | 自定义渠道 | 可空 |
| init_attendance_date | DATETIME | 首次到访日期 | 可空 |
| last_attendance_date | DATETIME | 最近到访日期 | 可空 |
| last_order_date | DATETIME | 最近下单日期 | 可空 |
| residential | VARCHAR(100) | 住宅小区 | 可空 |
| consumed_period | DECIMAL | 已消耗课时 | NOT NULL, 默认 0 |
| consumed_order_period | DECIMAL | 已消耗订单课时 | 可空 |
| telemarketing_user_id | BIGINT (FK) | 电话销售用户 ID | 可空, → system_users.id |
| marketer_user_id | BIGINT (FK) | 地推人员用户 ID | 可空, → system_users.id |
| sales_user_id | BIGINT (FK) | 课程顾问用户 ID | NOT NULL, → system_users.id |
| class_teacher_id | BIGINT (FK) | 班主任用户 ID | 可空, → system_users.id |
| sales_sub_user_id | BIGINT (FK) | 副销售用户 ID | 可空, → system_users.id |
| receptionist_user_id | BIGINT (FK) | 前台接待用户 ID | 可空, → system_users.id |
| booked | BOOLEAN | 是否已预约 | NOT NULL, 默认 false |
| registered_time | DATETIME | 报名时间 | 可空 |
| leave_time | DATETIME | 离开时间 | 可空 |
| remark | TEXT | 备注 | 可空 |
| creator | VARCHAR(64) | 创建者 ID | NOT NULL |
| create_time | DATETIME | 创建时间 | NOT NULL |
| updater | VARCHAR(64) | 更新者 ID | NOT NULL |
| update_time | DATETIME | 更新时间 | NOT NULL |
| deleted | BIT(1) | 软删除标记 | NOT NULL, 默认 0 |
| tenant_id | BIGINT | 租户 ID | NOT NULL, 默认 0 |

**索引推测：**
- PRIMARY KEY (id)
- INDEX idx_campus_id (campus_id)
- INDEX idx_student_id (student_id)
- INDEX idx_sales_user_id (sales_user_id)
- INDEX idx_create_time (create_time)
- INDEX idx_tenant_id (tenant_id)

---

### 1.2 student_info（学生信息表）

| Field Name | Type | Description | Validation Rules |
|-----------|------|-------------|-----------------|
| id | BIGINT (PK) | 学生 ID | 自增，NOT NULL |
| user_id | BIGINT (FK) | 关联系统用户 ID（家长） | NOT NULL, → system_users.id |
| name | VARCHAR(100) | 学生姓名 | NOT NULL |
| nickname | VARCHAR(100) | 昵称 | 可空 |
| avatar | VARCHAR(500) | 头像 URL | 可空 |
| face_db_name | VARCHAR(100) | 人脸库名称 | 可空 |
| face_entity_id | VARCHAR(100) | 人脸实体 ID | 可空 |
| face_id | VARCHAR(100) | 人脸 ID | 可空 |
| person_face_id | VARCHAR(100) | 人员人脸 ID | 可空 |
| face_verify_image | VARCHAR(500) | 人脸验证图片 URL | 可空 |
| twins | BIT(1) | 是否双胞胎 | NOT NULL, 默认 0 |
| custom_avatar | BIT(1) | 是否自定义头像 | NOT NULL, 默认 0 |
| mobile | VARCHAR(20) | 首要手机号码 | NOT NULL |
| mobile_relation | VARCHAR(20) | 手机号与学生关系 | NOT NULL; 枚举: dad/mom/其他 |
| sub_mobile_list | JSON | 副手机号列表 | 可空 |
| id_no | VARCHAR(30) | 身份证号 | 可空 |
| id_type | VARCHAR(10) | 证件类型 | 可空 |
| gender | TINYINT | 性别 | NOT NULL; 0=未知, 1=男, 2=女 |
| day_of_birth | DATE | 出生日期 | 可空 |
| tag | VARCHAR(200) | 标签 | 可空 |
| remark | TEXT | 备注 | 可空 |
| status | VARCHAR(20) | 学生状态 | 可空 |
| last_bind_code | VARCHAR(50) | 最近绑定码 | 可空 |
| wechat_id | VARCHAR(100) | 微信 ID | 可空 |
| primary_school | VARCHAR(100) | 小学 | 可空 |
| middle_school | VARCHAR(100) | 中学 | 可空 |
| high_school | VARCHAR(100) | 高中 | 可空 |
| nursery_school | VARCHAR(100) | 幼儿园 | 可空 |
| grade | VARCHAR(50) | 年级 | 可空; 关联 grades_*_tag 字典 |
| classes | VARCHAR(50) | 班级 | 可空 |
| creator | VARCHAR(64) | 创建者 ID | NOT NULL |
| create_time | DATETIME | 创建时间 | NOT NULL |
| updater | VARCHAR(64) | 更新者 ID | NOT NULL |
| update_time | DATETIME | 更新时间 | NOT NULL |
| deleted | BIT(1) | 软删除标记 | NOT NULL, 默认 0 |
| tenant_id | BIGINT | 租户 ID | NOT NULL, 默认 0 |

**索引推测：**
- PRIMARY KEY (id)
- INDEX idx_user_id (user_id)
- INDEX idx_mobile (mobile)
- INDEX idx_name (name)
- INDEX idx_tenant_id (tenant_id)

---

### 1.3 system_dept（部门/校区表 — 系统内置）

| Field Name | Type | Description | Validation Rules |
|-----------|------|-------------|-----------------|
| id | BIGINT (PK) | 部门 ID | 自增，NOT NULL |
| name | VARCHAR(100) | 部门名称 | NOT NULL |
| parent_id | BIGINT | 父部门 ID | NOT NULL, 默认 0 |
| sort | INT | 排序号 | NOT NULL, 默认 0 |
| leader_user_id | BIGINT | 负责人用户 ID | 可空 |
| status | TINYINT | 状态 | NOT NULL; 0=正常, 1=停用 |
| tenant_id | BIGINT | 租户 ID | NOT NULL |

---

### 1.4 student_tag（学生标签表 — 推测）

| Field Name | Type | Description | Validation Rules |
|-----------|------|-------------|-----------------|
| id | BIGINT (PK) | 标签 ID | 自增 |
| student_id | BIGINT (FK) | 学生 ID | NOT NULL, → student_info.id |
| tag_type | INT | 标签类型 | NOT NULL; 1=阶段标签, 2=2099转化, 3=续费标签, 4=第三方平台, 5=董事长优惠类别, 6=报读标签 |
| tag_value | VARCHAR(100) | 标签值 | NOT NULL |
| creator | VARCHAR(64) | 创建者 | NOT NULL |
| create_time | DATETIME | 创建时间 | NOT NULL |
| tenant_id | BIGINT | 租户 ID | NOT NULL |

---

### 1.5 leads_referral（线索转介绍关联表 — 推测）

| Field Name | Type | Description | Validation Rules |
|-----------|------|-------------|-----------------|
| id | BIGINT (PK) | 主键 | 自增 |
| leads_id | BIGINT (FK) | 线索 ID | NOT NULL, → marketing_leads.id |
| referral_type | INT | 转介绍类型 | NOT NULL; 0=无, 1=学生, 2=员工, 3=其他 |
| referral_name | VARCHAR(100) | 转介绍人名称 | 可空 |
| referral_user_id | BIGINT | 转介绍人 ID（学生或员工） | 可空 |
| tenant_id | BIGINT | 租户 ID | NOT NULL |

---

## 2. 核心实体关联 ER 图

```mermaid
erDiagram
    MARKETING_LEADS ||--|| STUDENT_INFO : "1:1 studentId"
    MARKETING_LEADS }o--|| SYSTEM_DEPT : "N:1 campusId"
    MARKETING_LEADS }o--|| SYSTEM_USERS : "N:1 salesUserId (课程顾问)"
    MARKETING_LEADS }o--o| SYSTEM_USERS : "N:1 classTeacherId (班主任)"
    MARKETING_LEADS }o--o| SYSTEM_USERS : "N:1 telemarketingUserId (电话销售)"
    MARKETING_LEADS }o--o| SYSTEM_USERS : "N:1 marketerUserId (地推人员)"
    MARKETING_LEADS }o--o| SYSTEM_USERS : "N:1 salesSubUserId (副销售)"
    MARKETING_LEADS }o--o| SYSTEM_USERS : "N:1 receptionistUserId (前台接待)"
    MARKETING_LEADS ||--o{ LEADS_REFERRAL : "1:N 转介绍"
    MARKETING_LEADS ||--o{ TRADE_ORDER : "1:N 订单(leadsId)"
    STUDENT_INFO ||--o{ STUDENT_TAG : "1:N 标签"
    STUDENT_INFO ||--o{ TRADE_ORDER : "1:N 订单(studentId)"
    STUDENT_INFO ||--o{ STUDENT_CLASS_HOUR : "1:N 课时余额"
    STUDENT_INFO ||--o{ CLASSES_ATTENDANCE : "1:N 考勤记录"
    STUDENT_INFO }o--|| SYSTEM_USERS : "N:1 userId (家长账号)"
    SYSTEM_DEPT ||--o{ SYSTEM_DEPT : "自引用 parentId"
    SYSTEM_DEPT ||--o{ TRADE_ORDER : "1:N 订单(deptId)"

    MARKETING_LEADS {
        bigint id PK
        bigint student_id FK
        bigint user_id FK
        bigint campus_id FK
        varchar channel "主渠道 RF/CC/TMK/PWI/WI/EX/OL"
        varchar detail_channel "细分渠道编码"
        int follow_up_progress "0待跟进/1跟进中/2流失中/7已失效"
        bigint sales_user_id FK "课程顾问"
        bigint class_teacher_id FK "班主任"
        bigint telemarketing_user_id FK "电话销售"
        bigint marketer_user_id FK "地推人员"
        varchar residential "住宅小区"
        decimal consumed_period "已消耗课时"
        boolean booked "是否已预约"
        datetime registered_time "报名时间"
        datetime create_time
        boolean deleted
    }

    STUDENT_INFO {
        bigint id PK
        bigint user_id FK "家长系统用户ID"
        varchar name "学生姓名"
        varchar mobile "首要手机号"
        varchar mobile_relation "dad/mom"
        tinyint gender "0未知/1男/2女"
        date day_of_birth "出生日期"
        varchar grade "年级"
        varchar classes "班级"
        varchar primary_school "小学"
        varchar wechat_id "微信ID"
        boolean twins "双胞胎"
        datetime create_time
        boolean deleted
    }

    STUDENT_TAG {
        bigint id PK
        bigint student_id FK
        int tag_type "1阶段/2转化/3续费/4第三方/5优惠/6报读"
        varchar tag_value
    }

    LEADS_REFERRAL {
        bigint id PK
        bigint leads_id FK
        int referral_type "0无/1学生/2员工/3其他"
        varchar referral_name
        bigint referral_user_id
    }

    SYSTEM_DEPT {
        bigint id PK
        varchar name "校区名称"
        bigint parent_id "父部门ID"
        tinyint status "0正常/1停用"
    }

    SYSTEM_USERS {
        bigint id PK
        varchar nickname "用户昵称"
        varchar username "用户名"
        bigint dept_id FK "所属部门"
    }
```

---

## 3. 字段与学生/销售信息区分

### 3.1 学生信息字段（存储在 student_info 表）
属于学生个人档案，不随线索变化：
- 姓名(name)、性别(gender)、出生日期(day_of_birth)
- 手机号(mobile)、与学生关系(mobile_relation)、副手机号(sub_mobile_list)
- 年级(grade)、班级(classes)
- 学校信息(primary_school/middle_school/high_school/nursery_school)
- 身份信息(id_no/id_type)
- 人脸信息(face_*)
- 微信(wechat_id)

### 3.2 销售信息字段（存储在 marketing_leads 表）
属于销售跟进维度，随跟进过程变化：
- 跟进进度(follow_up_progress)、意向(intention)
- 校区(campus_id)、渠道(channel/detail_channel)
- 跟进人员（salesUserId, classTeacherId, telemarketingUserId, marketerUserId）
- 到访记录(init/last_attendance_date)
- 订单记录(last_order_date)
- 课时消耗(consumed_period)
- 预约状态(booked)、报名时间(registered_time)
- 住宅小区(residential)
- 转介绍信息

---

## 4. 观察与总结

### 4.1 设计特点
1. **线索-学生一体化**：创建线索时自动创建学生记录，实现了从销售到教务的数据贯通
2. **多校区隔离**：通过 campusId 和 dept 体系实现数据隔离
3. **灵活的渠道追踪**：两级渠道体系 + 转介绍机制，满足教育培训行业的营销追踪需求
4. **多角色跟进**：一条线索可分配课程顾问、班主任、电话销售、地推人员等多个跟进角色

### 4.2 值得在重构中改进的点
1. 渠道管理应该独立成表，避免字典数据无限膨胀
2. 住宅小区信息应规范化存储（目前似乎散落在多处）
3. 编辑表单中"董事长优惠类别"重复出现的 Bug 需修复
4. 列表查询应支持默认显示当前用户所属校区的数据，减少用户操作步骤
