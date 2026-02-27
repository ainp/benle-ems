# 教务模块表结构（任务 4.3）

> 产出时间：2026-02-27
> 置信度说明：🟢=确定（API数据直接验证） 🟡=推测（基于字段命名和枚举推断）

---

## 1. classes_info（班级信息表）

🟢 来源：`GET /admin-api/classes/info/page`

| 字段名 | 类型 | 可空 | 说明 | 枚举/FK |
|--------|------|------|------|---------|
| id | INT PK | N | 班级主键 | |
| name | VARCHAR(255) | N | 班级全名 | |
| abbr | VARCHAR(100) | Y | 班级简称 | |
| yearly_name | VARCHAR(255) | Y | 年度名称（全年班） | |
| yearly_abbr | VARCHAR(100) | Y | 年度简称 | |
| no | VARCHAR(20) | N | 班级编号 (e+YYMMDD+seq) | |
| type | TINYINT | N | 班级类型 | 1=普通班 2=一对一 3=体验班 5=其它 |
| status | TINYINT | N | 班级状态 | 1=待开课 2=开课中有座位 3=开课中无座位 4=已结课 |
| dept_id | INT FK | N | 校区ID | → system_dept.id |
| course_id | INT FK | N | 课程ID | → product_spu.id |
| category_id | INT FK | N | 课程分类 | → product_category.id |
| classroom_id | INT FK | Y | 默认教室 | → classroom_info.id |
| season_tag | VARCHAR(20) | Y | 学期标签 | course_season 字典 |
| course_tag | VARCHAR(50) | Y | 课程标签 | |
| stage_tag | VARCHAR(20) | Y | 阶段标签 | classes_stage_tag 字典 |
| annual_tag | VARCHAR(20) | Y | 年度标签 | classes_annual_tag 字典 |
| start_time | BIGINT | Y | 开班时间(ms) | |
| end_time | BIGINT | Y | 结课时间(ms) | |
| max_student | INT | N | 最大学生数 | |
| min_student | INT | N | 最低开班人数 | |
| default_student_count | INT | N | 默认座位数 | |
| student_count | INT | N | 当前学生数 | |
| deduct | INT | N | 默认扣课时 | |
| benefit | DECIMAL(4,1) | N | 赠课系数 | |
| avg_targeted_class_hour | INT | Y | 平均目标课时 | |
| full_targeted_class_hour | INT | Y | 满班目标课时 | |
| allow_over_staff | BOOLEAN | N | 允许超编 | |
| check_status | TINYINT | Y | 审核状态 | |
| special_start_time | BIGINT | Y | 特殊开班时间(ms) | |
| special_tag | VARCHAR(50) | Y | 特殊标签 | |
| remark | TEXT | Y | 备注 | |
| create_time | BIGINT | N | 创建时间 | |
| update_time | BIGINT | N | 更新时间 | |
| creator | VARCHAR(20) | N | 创建人ID | |
| updater | VARCHAR(20) | N | 更新人ID | |
| deleted | BOOLEAN | N | 逻辑删除 | |

---

## 2. classroom_info（教室信息表）

🟢 来源：排课详情中内嵌的 classroomInfo 对象

| 字段名 | 类型 | 可空 | 说明 | 枚举/FK |
|--------|------|------|------|---------|
| id | INT PK | N | 教室主键 | |
| name | VARCHAR(50) | N | 教室名称 | |
| alias | VARCHAR(50) | Y | 教室别名 | |
| dept_id | INT FK | N | 所属校区 | → system_dept.id |
| max_student | INT | N | 成人最大容量 | |
| max_student_child | INT | Y | 儿童最大容量 | |
| status | TINYINT | N | 教室状态 | 1=正常 2=暂停 |
| type | TINYINT | N | 教室类型 | |
| sort | INT | Y | 排序值 | |
| proportion | INT | Y | 占比(%) | |
| max_occupancy | INT | Y | 最大同时占用数 | |
| remark | TEXT | Y | 备注 | |
| create_time | BIGINT | N | 创建时间 | |
| update_time | BIGINT | N | 更新时间 | |
| creator | VARCHAR(20) | N | 创建人ID | |
| updater | VARCHAR(20) | N | 更新人ID | |
| deleted | BOOLEAN | N | 逻辑删除 | |

---

## 3. classes_schedule（排课表）

🟢 来源：`GET /admin-api/classes/schedule/page/detail` (2,130 条)

| 字段名 | 类型 | 可空 | 说明 | 枚举/FK |
|--------|------|------|------|---------|
| id | INT PK | N | 排课主键 | |
| type | TINYINT | N | 排课类型 | 1=正常课 🟡2=补课 |
| classes_id | INT FK | N | 所属班级 | → classes_info.id |
| course_id | INT FK | N | 课程ID | → product_spu.id |
| no | VARCHAR(30) | N | 排课编号 | 班级编号-三位序号 |
| schedule_date | DATE | N | 上课日期 | 存储为[Y,M,D]数组 |
| start_time | TIME | N | 开始时间 | 存储为[H,M]数组 |
| end_time | TIME | N | 结束时间 | 存储为[H,M]数组 |
| status | TINYINT | N | 排课状态 | 🟡 0=未上课 1=已上课 |
| deduct | INT | N | 扣课时数 | |
| benefit | DECIMAL(4,1) | N | 赠课课时 | |
| total_period | INT | N | 总扣课时(所有出勤学生) | |
| total_tuition | DECIMAL(10,2) | N | 总扣学费(元) | |
| students_count | INT | N | 应到学生数 | |
| missed_count | INT | N | 缺勤学生数 | |
| remedial_count | INT | N | 补课学生数 | |
| feedback_count | INT | N | 反馈数 | |
| teacher_id | INT FK | N | 授课教师 | → system_users.id |
| remedial_teacher_id | INT FK | Y | 补课教师 | → system_users.id |
| classroom_id | INT FK | N | 上课教室 | → classroom_info.id |
| assistant_id | INT FK | Y | 助教 | → system_users.id |
| topic | VARCHAR(100) | Y | 课程主题 | |
| interval_id | INT FK | Y | 时段ID | |
| day_of_week | TINYINT | Y | 星期几(模板用) | |
| remark | TEXT | Y | 备注 | |
| create_time | BIGINT | N | 创建时间 | |
| update_time | BIGINT | N | 更新时间 | |
| creator | VARCHAR(20) | N | 创建人ID | |
| updater | VARCHAR(20) | N | 更新人ID | |
| deleted | BOOLEAN | N | 逻辑删除 | |

---

## 4. classes_attendance（考勤记录表）

🟢 来源：`GET /admin-api/classes/attendance/page/detail` (577+ 条)

| 字段名 | 类型 | 可空 | 说明 | 枚举/FK |
|--------|------|------|------|---------|
| id | INT PK | N | 考勤主键 | |
| classes_id | INT FK | N | 班级ID | → classes_info.id |
| course_id | INT FK | N | 课程ID | → product_spu.id |
| schedule_id | INT FK | N | 排课ID | → classes_schedule.id |
| student_id | INT FK | N | 学生ID | → student_info.id |
| teacher_id | INT FK | N | 教师ID | → system_users.id |
| classroom_id | INT FK | Y | 教室ID | → classroom_info.id |
| assistant_id | INT FK | Y | 助教ID | |
| subject_id | INT FK | Y | 科目ID | |
| no | VARCHAR(40) | N | 考勤编号 | 排课编号-学生ID |
| status | TINYINT | N | 考勤状态 | 0=未点名 1=到课 2=迟到 3=请假 4=缺课 5=已补课 |
| absent_type | TINYINT | Y | 请假类型 | 1=病假 2=事假 |
| trial | BOOLEAN | N | 是否试听 | |
| modified | BOOLEAN | N | 是否修改过 | |
| record_gateway | TINYINT | N | 记录方式 | 1=人脸 2=手动 3=自动 |
| clock_in_time | BIGINT | Y | 打卡时间(ms) | |
| deduct | INT | N | 扣课时数 | 到课/迟到=schedule.deduct, 请假/缺课=0 |
| deduct_tuition | DECIMAL(10,2) | N | 扣学费(元) | |
| snap_period_remains | INT | Y | 快照-剩余课时 | |
| snap_tuition_remains | DECIMAL(10,2) | Y | 快照-剩余学费 | |
| snap_leave_times | INT | Y | 快照-请假次数 | |
| absent_attendance_id | INT FK | Y | 缺勤关联考勤ID | → classes_attendance.id |
| dept_id | INT FK | N | 校区ID | → system_dept.id |
| remark | TEXT | Y | 备注 | |

---

## 5. classes_remedial（补课记录表）

🟢 来源：`GET /admin-api/classes/remedial/page/detail`

| 字段名 | 类型 | 可空 | 说明 | 枚举/FK |
|--------|------|------|------|---------|
| id | INT PK | N | 补课主键 | |
| classes_id | INT FK | N | 原班级ID | → classes_info.id |
| schedule_id | INT FK | N | 原排课ID | → classes_schedule.id |
| student_id | INT FK | N | 学生ID | → student_info.id |
| attendance_id | INT FK | N | 原考勤ID | → classes_attendance.id |
| teacher_id | INT FK | N | 补课教师 | → system_users.id |
| classroom_id | INT FK | N | 补课教室 | → classroom_info.id |
| remedial_type | TINYINT | N | 补课类型 | 1=待补课 2=补课待上课 3=单独补课 6=当月补 7=已补课 8=无须补课 9=不补课 |
| remedial_time | BIGINT | Y | 补课时间(ms) | |
| status | TINYINT | N | 状态 | |
| dept_id | INT FK | N | 校区ID | → system_dept.id |
| remark | TEXT | Y | 备注 | |
| schedule_date | DATE | Y | 补课日期 | |
| schedule_time | TIME | Y | 补课时间 | |
| create_time | BIGINT | N | 创建时间 | |

---

## 6. student_class_hour（学生课时表）

🟡 来源：课时调整记录反推 + `GET /admin-api/student/class-hour/page`

| 字段名 | 类型 | 可空 | 说明 | 枚举/FK |
|--------|------|------|------|---------|
| id | INT PK | N | 课时主键 | |
| student_id | INT FK | N | 学生ID | → student_info.id |
| user_id | INT FK | N | 用户ID | → system_users.id |
| leads_id | INT FK | N | 线索ID | → marketing_leads.id |
| dept_id | INT FK | N | 校区ID | → system_dept.id |
| season_tag | VARCHAR(20) | N | 学期标签 | course_season 字典 |
| root_category_id | INT FK | N | 课程大类 | → product_category.id |
| period | INT | N | 总课时数 | |
| period_remains | INT | N | 剩余课时数 | |
| tuition | DECIMAL(10,2) | N | 总学费(元) | |
| tuition_remains | DECIMAL(10,2) | N | 剩余学费(元) | |
| unit_price | DECIMAL(8,2) | N | 课时单价(元) | |

---

## 7. student_class_hour_adjust（课时调整表）

🟢 来源：`GET /admin-api/student/class-hour-adjust/page` (16,131 条)

| 字段名 | 类型 | 可空 | 说明 | 枚举/FK |
|--------|------|------|------|---------|
| id | INT PK | N | 调整主键 | |
| no | VARCHAR(30) | N | 调整编号 | f+YYYYMMDDHHmmss+seq |
| related_order_no | VARCHAR(30) | Y | 关联订单号 | |
| student_id | INT FK | N | 学生ID | → student_info.id |
| class_hour_id | INT FK | Y | 课时记录ID | → student_class_hour.id |
| user_id | INT FK | N | 用户ID | → system_users.id |
| leads_id | INT FK | N | 线索ID | → marketing_leads.id |
| order_id | INT FK | Y | 关联订单 | → trade_order.id |
| dept_id | INT FK | N | 校区ID | → system_dept.id |
| season_tag | VARCHAR(20) | N | 学期标签 | |
| root_category_id | INT FK | N | 课程分类 | |
| adjust_type | TINYINT | N | 调整类型 | 1=增加 2~6=减少A~X 7=预收款增减 |
| adjust_gateway | TINYINT | N | 调整方式 | 1~8 对应 F1~F8 |
| status | TINYINT | N | 审核状态 | 1=待审核 2=通过 3=驳回 4=取消 5=自动 6=撤回 |
| init_period | INT | N | 调整前课时 | |
| final_period | INT | N | 调整后课时 | |
| operate_period | INT | N | 变化课时(±) | |
| init_unit_price | DECIMAL(8,2) | N | 调整前单价(元) | |
| final_unit_price | DECIMAL(8,2) | N | 调整后单价(元) | |
| init_tuition | DECIMAL(10,2) | N | 调整前学费(元) | |
| final_tuition | DECIMAL(10,2) | N | 调整后学费(元) | |
| operate_tuition | DECIMAL(10,2) | N | 变化学费(±)(元) | |
| checker | INT FK | Y | 审核人ID | → system_users.id |
| checker_name | VARCHAR(50) | Y | 审核人名称 | |
| check_time | BIGINT | Y | 审核时间(ms) | |
| adjust_comment | TEXT | Y | 审核意见 | |
| deprecated | BOOLEAN | N | 是否废弃 | |
| remark | TEXT | Y | 调整原因 | |
| create_time | BIGINT | N | 创建时间 | |
| creator_name | VARCHAR(50) | N | 创建人名称 | |
| student_name | VARCHAR(50) | N | 学生名称(冗余) | |
| sales_user_name | VARCHAR(50) | Y | 销售人员名称(冗余) | |

---

## 8. classes_homework（作业表）

🟢 来源：`GET /admin-api/classes/homework/page` (941 条)

| 字段名 | 类型 | 可空 | 说明 | 枚举/FK |
|--------|------|------|------|---------|
| id | INT PK | N | 作业主键 | |
| schedule_id | INT FK | N | 关联排课 | → classes_schedule.id |
| classes_id | INT FK | N | 关联班级 | → classes_info.id |
| title | VARCHAR(200) | N | 作业标题 | |
| content | TEXT | Y | 作业内容(HTML) | |
| sample_text | TEXT | Y | 示范文本 | |
| show_content | BOOLEAN | N | 显示内容开关 | |
| show_video | BOOLEAN | N | 显示视频开关 | |
| show_image | BOOLEAN | N | 显示图片开关 | |
| show_voice | BOOLEAN | N | 显示音频开关 | |
| require_video | BOOLEAN | N | 要求提交视频 | |
| require_image | BOOLEAN | N | 要求提交图片 | |
| require_voice | BOOLEAN | N | 要求提交音频 | |
| allow_sample | BOOLEAN | N | 允许示范 | |
| publicly | BOOLEAN | N | 是否公开 | |
| student_list | TEXT | Y | 学生ID列表(逗号分隔) | |
| video_list | TEXT | Y | 视频URL(逗号分隔) | |
| audio_list | TEXT | Y | 音频URL | |
| img_list | TEXT | Y | 图片URL | |
| expiry_date | DATE | Y | 截止日期 | |
| unread_count | INT | N | 未读数 | |
| read_count | INT | N | 已读数 | |
| done_count | INT | N | 已完成数 | |
| undone_count | INT | N | 未完成数 | |
| correct_count | INT | N | 批改数 | |
| status | TINYINT | N | 作业状态 | |
| last_notice_time | BIGINT | Y | 最后通知时间(ms) | |
| create_time | BIGINT | N | 创建时间 | |

---

## 9. ER 关系图

```mermaid
erDiagram
    SYSTEM_DEPT ||--o{ CLASSES_INFO : "校区下设班级"
    SYSTEM_DEPT ||--o{ CLASSROOM_INFO : "校区下设教室"
    PRODUCT_SPU ||--o{ CLASSES_INFO : "课程开设班级"
    CLASSROOM_INFO ||--o{ CLASSES_INFO : "教室安排班级"

    CLASSES_INFO ||--o{ CLASSES_SCHEDULE : "班级生成排课"
    CLASSES_INFO ||--o{ CLASSES_HOMEWORK : "班级布置作业"

    CLASSES_SCHEDULE ||--o{ CLASSES_ATTENDANCE : "排课记录考勤"
    CLASSES_SCHEDULE ||--o{ CLASSES_HOMEWORK : "排课关联作业"
    CLASSES_SCHEDULE ||--o{ CLASSES_REMEDIAL : "排课安排补课"

    STUDENT_INFO ||--o{ CLASSES_ATTENDANCE : "学生考勤记录"
    STUDENT_INFO ||--o{ CLASSES_REMEDIAL : "学生补课记录"
    STUDENT_INFO ||--o{ STUDENT_CLASS_HOUR : "学生课时余额"
    STUDENT_INFO ||--o{ STUDENT_CLASS_HOUR_ADJUST : "学生课时调整"

    CLASSES_ATTENDANCE ||--o{ CLASSES_REMEDIAL : "缺勤安排补课"

    STUDENT_CLASS_HOUR ||--o{ STUDENT_CLASS_HOUR_ADJUST : "课时被调整"

    SYSTEM_USERS ||--o{ CLASSES_SCHEDULE : "教师排课"
    SYSTEM_USERS ||--o{ CLASSES_ATTENDANCE : "教师点名"
    SYSTEM_USERS ||--o{ STUDENT_CLASS_HOUR_ADJUST : "审核人"
    CLASSROOM_INFO ||--o{ CLASSES_SCHEDULE : "教室排课"

    CLASSES_INFO {
        int id PK
        varchar name
        varchar no
        int type
        int status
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
        int status
    }

    CLASSES_SCHEDULE {
        int id PK
        int classes_id FK
        varchar no
        date schedule_date
        time start_time
        time end_time
        int deduct
        decimal benefit
        int total_period
        int teacher_id FK
        int classroom_id FK
    }

    CLASSES_ATTENDANCE {
        int id PK
        int schedule_id FK
        int student_id FK
        varchar no
        int status
        int record_gateway
        int deduct
        decimal deduct_tuition
        int snap_period_remains
    }

    CLASSES_REMEDIAL {
        int id PK
        int schedule_id FK
        int student_id FK
        int attendance_id FK
        int remedial_type
        bigint remedial_time
    }

    STUDENT_CLASS_HOUR {
        int id PK
        int student_id FK
        varchar season_tag
        int period
        int period_remains
        decimal tuition
        decimal unit_price
    }

    STUDENT_CLASS_HOUR_ADJUST {
        int id PK
        varchar no
        int student_id FK
        int class_hour_id FK
        int adjust_type
        int adjust_gateway
        int status
        int operate_period
        decimal operate_tuition
    }

    CLASSES_HOMEWORK {
        int id PK
        int schedule_id FK
        int classes_id FK
        varchar title
        text content
        date expiry_date
        int done_count
    }
```

---

## 10. 与其他模块的关联

### 10.1 与交易订单模块

```
trade_order → 支付完成 → 成交办理 → 增加 student_class_hour
student_class_hour_adjust → 可关联 order_id → trade_order
```

### 10.2 与线索/学生模块

```
marketing_leads → student_info → student_class_hour → classes_attendance
                                      ↓
                               student_class_hour_adjust
```

### 10.3 跨模块 FK 汇总

| 教务实体 | 外键字段 | 引用模块 | 引用表 |
|----------|---------|---------|--------|
| classes_info | dept_id | 系统 | system_dept |
| classes_info | course_id | 商品 | product_spu |
| classes_info | category_id | 商品 | product_category |
| classes_attendance | student_id | 学生 | student_info |
| classes_schedule | teacher_id | 系统 | system_users |
| student_class_hour | leads_id | 营销 | marketing_leads |
| student_class_hour_adjust | order_id | 交易 | trade_order |
