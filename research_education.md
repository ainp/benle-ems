# 研究报告：教务执行闭环（任务 4.3）

> 产出时间：2026-02-27
> 数据来源：Playwright 自动化探测 + API 拦截分析
> 对应任务：Phase 1 任务 4.3 - 教务执行闭环逆向分析

---

## 1. 教务执行闭环总览

旧系统的教务执行遵循以下核心闭环：

```
开班(Classes) → 排课(Schedule) → 上课考勤(Attendance) → 扣课时费 → 请假/补课(Remedial) → 作业(Homework)
                                                          ↕
                                              课时调整(ClassHourAdjust)
```

### 1.1 关键发现

1. **班级(Classes)是教务核心实体**：班级关联校区、教师、教室、课程、学期，是排课和考勤的基础单元
2. **排课(Schedule)采用批次模式**：一个班级可以批量生成多节排课，编号规则为 `班级编号-序号`（如 `e26012404-015`）
3. **考勤有三种记录方式**：人脸识别（1）、手动操作（2）、自动（3），人脸识别是主要方式
4. **课时扣费在考勤点名时触发**：到课/迟到扣课时，请假/缺课不扣课时但有快照记录
5. **补课系统复杂**：请假后可安排补课，补课有7种状态流转（无须补课→待补课→补课待上课→单独补课/当月补/不补课/已补课）
6. **课时调整是独立审批流**：7种调整类型 × 7种调整方式，支持跨学期转课
7. **班级命名包含丰富的元信息**：`校区+学期+课程类型+教师+班级代号+课程级别+教室-开班日期`

### 1.2 数据规模

| 实体 | 总记录数 | 来源 API |
|------|---------|----------|
| 排课(Schedule) | 2,130 | `classes/schedule/page/detail` |
| 考勤/请假(Attendance) | 577（请假记录） | `classes/attendance/page/detail` |
| 课时调整(ClassHourAdjust) | 16,131 | `student/class-hour-adjust/page` |
| 作业(Homework) | 941 | `classes/homework/page` |
| 点名完毕(AttendanceDone) | 470 | `classes/schedule/page/attendance/summary` |

---

## 2. 核心实体分析

### 2.1 classes_info（班级信息表）

**来源 API**: `GET /admin-api/classes/info/page`

班级是教务模块的根实体，承载了排课、考勤、学生分组的全部信息。

| 字段名 | 类型 | 说明 | 值样本 |
|--------|------|------|--------|
| id | INT | 班级主键 | 1556 |
| name | VARCHAR | 班级全名 | "东莞校区2026寒英文戏剧课程张静如Ruby0304C2阅读C教室-02月02日" |
| abbr | VARCHAR | 班级简称 | "26寒C2阅读C教室东莞校区" |
| yearlyName | VARCHAR | 年度名称（全年班用） | null |
| yearlyAbbr | VARCHAR | 年度简称 | null |
| no | VARCHAR | 班级编号 | "e26012404"（格式: e+年+月+日+序号） |
| type | INT | 班级类型 | 1=普通班, 2=一对一, 3=体验班, 5=其它 |
| status | INT | 班级状态 | 1=待开课, 2=开课中-有座位, 3=开课中-无座位, 4=已结课 |
| deptId | INT(FK) | 校区ID | → system_dept.id |
| courseId | INT(FK) | 课程ID | → product_spu.id (661=英文戏剧课程) |
| categoryId | INT(FK) | 课程分类ID | → product_category.id (65=英文戏剧) |
| classroomId | INT(FK) | 默认教室ID | → classroom_info.id |
| seasonTag | VARCHAR | 学期标签 | "2026_winter" |
| courseTag | VARCHAR | 课程标签 | null |
| stageTag | VARCHAR | 阶段标签 | null（一期/二期/三期/四期） |
| annualTag | VARCHAR | 年度标签 | null（KP1/KP2/SD1/LD3等级别标签） |
| startTime | BIGINT(ms) | 开班时间 | 1769961600000 |
| endTime | BIGINT(ms) | 结课时间 | 1770739200000 |
| maxStudent | INT | 最大学生数 | 15 |
| minStudent | INT | 最低开班人数 | 8 |
| defaultStudentCount | INT | 默认座位数 | 16 |
| studentCount | INT | 当前学生数 | 5 |
| deduct | INT | 默认扣课时数 | 2 |
| benefit | DECIMAL | 赠课系数 | 1（表示每扣2课时赠1课时） |
| avgTargetedClassHour | INT | 平均目标课时 | 30 |
| fullTargetedClassHour | INT | 满班目标课时 | 450（=maxStudent×avgTarget） |
| allowOverStaff | BOOLEAN | 允许超编 | false |
| checkStatus | INT | 审核状态 | 0 |
| specialStartTime | BIGINT(ms) | 特殊开班时间 | |
| specialTag | VARCHAR | 特殊标签 | null |

#### 班级命名规则解析

班级全名格式：`{校区}+{学期}+{课程类型}+{教师名}+{代号}+{级别}+{课程细分}+{教室}-{开班日期}`

示例解析 `东莞校区2026寒英文戏剧课程张静如Ruby0304C2阅读C教室-02月02日`：
- 校区：东莞校区
- 学期：2026寒
- 课程类型：英文戏剧课程
- 教师：张静如Ruby
- 代号：0304（含义待确认，可能是时段编号）
- 级别：C2（对应课程级别体系 A/B/C/K/P/T）
- 课程细分：阅读
- 教室：C教室
- 开班日期：02月02日

#### 班级编号规则

格式：`e{YY}{MM}{DD}{seq}`
- `e` = 英文戏剧（固定前缀）
- `{YY}` = 两位年份
- `{MM}{DD}` = 开班日期
- `{seq}` = 当日序号（两位数 01-99）

示例：`e26012404` = 英文戏剧 2026年1月24日 第04班

---

### 2.2 classes_schedule（排课表）

**来源 API**: `GET /admin-api/classes/schedule/page/detail`
**总数据量**: 2,130 条

排课是班级的时间切片，每条排课记录代表一节具体的课。

| 字段名 | 类型 | 说明 | 值样本 |
|--------|------|------|--------|
| id | INT | 排课主键 | 31604 |
| type | INT | 排课类型 | 1=正常课, 2=补课（推测） |
| classesId | INT(FK) | 所属班级 | → classes_info.id |
| courseId | INT(FK) | 课程ID | → product_spu.id |
| no | VARCHAR | 排课编号 | "e26012404-015"（班级编号-序号） |
| scheduleDate | DATE | 上课日期 | [2026, 2, 10] |
| startTime | TIME | 开始时间 | [15, 30] → "15:30" |
| endTime | TIME | 结束时间 | [17, 0] → "17:00" |
| status | INT | 排课状态 | 0=未上课, 1=已上课（待确认） |
| deduct | INT | 本节扣课时 | 2 或 3 |
| benefit | DECIMAL | 赠课课时 | 1 或 1.5 |
| totalPeriod | INT | 总扣课时（所有学生） | 6（=studentsCount × deduct - missedCount × deduct） |
| totalTuition | DECIMAL | 总扣学费（元） | 380.06 |
| studentsCount | INT | 应到学生数 | 6 |
| missedCount | INT | 缺勤学生数 | 2 |
| remedialCount | INT | 补课学生数 | 0 |
| feedbackCount | INT | 反馈数 | 0 |
| teacherId | INT(FK) | 授课教师 | → system_users.id |
| remedialTeacherId | INT(FK) | 补课教师 | null |
| classroomId | INT(FK) | 上课教室 | → classroom_info.id |
| assistantId | INT(FK) | 助教 | null |
| topic | VARCHAR | 课程主题 | null |
| intervalId | INT | 时段ID | null |
| dayOfWeek | INT | 星期几 | null（排课模板用） |

#### 排课编号规则

格式：`{班级编号}-{三位序号}`
- 示例：`e26012404-015` = 班级 e26012404 的第15节课

#### deduct 与 benefit 的关系

- `deduct=2, benefit=1`：每节课扣2课时，赠送1课时，实际消耗1课时
- `deduct=3, benefit=1.5`：每节课扣3课时，赠送1.5课时，实际消耗1.5课时
- **benefit 是赠课机制**：学生购买N课时，实际可上 N/(deduct-benefit) 节课
- totalPeriod 计算公式：`(studentsCount - missedCount) × deduct`

---

### 2.3 classes_attendance（考勤记录表）

**来源 API**: `GET /admin-api/classes/attendance/page/detail`
**请假记录**: 577 条

考勤记录是排课与学生的交叉表，每个学生在每节排课中有一条考勤记录。

| 字段名 | 类型 | 说明 | 值样本 |
|--------|------|------|--------|
| id | INT | 考勤主键 | 324686 |
| classesId | INT(FK) | 班级ID | → classes_info.id |
| courseId | INT(FK) | 课程ID | |
| scheduleId | INT(FK) | 排课ID | → classes_schedule.id |
| studentId | INT(FK) | 学生ID | → student_info.id |
| teacherId | INT(FK) | 教师ID | |
| classroomId | INT(FK) | 教室ID（可空） | null（使用排课的教室） |
| assistantId | INT(FK) | 助教ID | null |
| subjectId | INT(FK) | 科目ID | null |
| no | VARCHAR | 考勤编号 | "e26012102-009-16357"（排课编号-学生ID） |
| status | INT | 考勤状态 | 0=未点名, 1=到课, 2=迟到, 3=请假, 4=缺课, 5=已补课 |
| absentType | INT | 请假类型 | 1=病假, 2=事假（推测，复用 bpm_oa_leave_type） |
| trial | BOOLEAN | 是否试听 | false |
| modified | BOOLEAN | 是否修改过 | false |
| recordGateway | INT | 记录方式 | 1=人脸, 2=手动, 3=自动 |
| clockInTime | BIGINT(ms) | 打卡时间 | 1770711282000 |
| deduct | INT | 扣课时数 | 0（请假不扣）/ 2（到课扣） |
| deductTuition | DECIMAL | 扣学费 | 0 / 具体金额 |
| snapPeriodRemains | INT | 快照-剩余课时 | 12 |
| snapTuitionRemains | DECIMAL | 快照-剩余学费 | 1308.49 |
| snapLeaveTimes | INT | 快照-请假次数 | null |
| absentAttendanceId | INT(FK) | 缺勤关联考勤ID | null（补课时使用） |
| remark | VARCHAR | 备注 | null |
| deptId | INT(FK) | 校区ID | |

#### 考勤状态流转

```
未点名(0) ──到课──→ 到课(1) ──扣课时──→ 完成
     │
     ├──迟到──→ 迟到(2) ──扣课时──→ 完成
     │
     ├──请假──→ 请假(3) ──不扣课时──→ 安排补课 → 已补课(5)
     │
     └──缺课──→ 缺课(4) ──不扣课时──→ 是否安排补课？
```

#### 考勤编号规则

格式：`{排课编号}-{学生ID}`
- 示例：`e26012102-009-16357` = 排课 e26012102-009 中学生 16357 的考勤记录

#### 快照字段的重要性

每条考勤记录都保存了学生在**点名时刻**的课时和学费余额快照：
- `snapPeriodRemains`：剩余课时数
- `snapTuitionRemains`：剩余学费（元）
- 这些快照用于事后对账和审计，确保扣费计算的可追溯性

---

### 2.4 classes_remedial（补课记录表）

**来源 API**: `GET /admin-api/classes/remedial/page/detail`

补课是请假后的补救流程，将学生安排到其他排课中补课。

| 字段名 | 类型 | 说明 | 值样本 |
|--------|------|------|--------|
| id | INT | 补课主键 | 3600 |
| classesId | INT(FK) | 原班级ID | → classes_info.id |
| scheduleId | INT(FK) | 原排课ID | → classes_schedule.id |
| studentId | INT(FK) | 学生ID | → student_info.id |
| attendanceId | INT(FK) | 原考勤记录ID | → classes_attendance.id |
| teacherId | INT(FK) | 补课教师ID | |
| classroomId | INT(FK) | 补课教室ID | |
| remedialType | INT | 补课类型 | 1=待补课, 2=补课待上课, 3=单独补课, 6=当月补, 7=已补课, 8=无须补课, 9=不补课 |
| remedialTime | BIGINT(ms) | 补课时间 | 1746358200000 |
| status | INT | 补课状态 | 2 |
| deptId | INT(FK) | 校区ID | |
| remark | VARCHAR | 备注 | "" |
| scheduleDate | DATE | 补课日期 | [2025, 3, 29] |
| scheduleTime | TIME | 补课时间 | [9, 0] |

#### 补课状态流转

```
待补课(1) → 补课待上课(2) → 已补课(7)
     │              │
     ├→ 单独补课(3)  ├→ 当月补(6)
     │
     ├→ 不补课(9)
     │
     └→ 无须补课(8)
```

---

### 2.5 classroom_info（教室信息表）

| 字段名 | 类型 | 说明 | 值样本 |
|--------|------|------|--------|
| id | INT | 教室主键 | 91 |
| name | VARCHAR | 教室名称 | "C教室" |
| alias | VARCHAR | 教室别名 | "C教室" |
| deptId | INT(FK) | 所属校区 | → system_dept.id |
| maxStudent | INT | 成人最大容量 | 20 |
| maxStudentChild | INT | 儿童最大容量 | 25 |
| status | INT | 教室状态 | 1=正常, 2=暂停 |
| type | INT | 教室类型 | 1 |
| sort | INT | 排序 | 3 |
| proportion | INT | 占比（百分比） | 30 |
| maxOccupancy | INT | 最大同时使用数 | 1 |

---

### 2.6 student_class_hour（学生课时表）

学生课时是学生在某个学期/课程下的课时余额记录。

| 字段名 | 类型 | 说明 | 值样本 |
|--------|------|------|--------|
| id | INT | 课时主键 | 26217 |
| studentId | INT(FK) | 学生ID | → student_info.id |
| userId | INT(FK) | 用户ID | → system_users.id |
| leadsId | INT(FK) | 线索ID | → marketing_leads.id |
| deptId | INT(FK) | 校区ID | |
| seasonTag | VARCHAR | 学期标签 | "2026_winter" |
| rootCategoryId | INT(FK) | 课程大类ID | 65 |
| period | INT | 总课时数 | 30 |
| periodRemains | INT | 剩余课时数 | 12 |
| tuition | DECIMAL | 总学费（元） | 1965.67 |
| tuitionRemains | DECIMAL | 剩余学费（元） | 1308.49 |
| unitPrice | DECIMAL | 课时单价（元） | 65.52 |

---

### 2.7 student_class_hour_adjust（课时调整表）

**来源 API**: `GET /admin-api/student/class-hour-adjust/page`
**总数据量**: 16,131 条

课时调整是独立于正常上课流程的修正机制，用于转课、退课、调价等操作。

| 字段名 | 类型 | 说明 | 值样本 |
|--------|------|------|--------|
| id | INT | 调整主键 | 16916 |
| no | VARCHAR | 调整编号 | "f202602261751422"（格式: f+年月日时分秒+序号） |
| relatedOrderNo | VARCHAR | 关联订单号 | null |
| studentId | INT(FK) | 学生ID | → student_info.id |
| classHourId | INT(FK) | 课时记录ID | → student_class_hour.id |
| userId | INT(FK) | 用户ID | |
| leadsId | INT(FK) | 线索ID | |
| orderId | INT(FK) | 关联订单ID | null |
| deptId | INT(FK) | 校区ID | |
| seasonTag | VARCHAR | 学期标签 | "2026_winter" |
| rootCategoryId | INT(FK) | 课程分类 | 65 |
| adjustType | INT | 调整类型 | 见下方枚举 |
| adjustGateway | INT | 调整方式/来源 | 见下方枚举 |
| status | INT | 审核状态 | 1=待审核, 2=审核通过, 3=已驳回, 4=已取消, 5=自动处理, 6=已撤回 |
| **课时变化** | | | |
| initPeriod | INT | 调整前课时 | 20 |
| finalPeriod | INT | 调整后课时 | 21 |
| operatePeriod | INT | 操作课时（正=增加,负=减少） | 1 |
| **学费变化** | | | |
| initUnitPrice | DECIMAL | 调整前单价 | 65.52 |
| finalUnitPrice | DECIMAL | 调整后单价 | 67.78 |
| initTuition | DECIMAL | 调整前学费 | 1965.67 |
| finalTuition | DECIMAL | 调整后学费 | 1965.67 |
| operateTuition | DECIMAL | 操作学费 | 0 |
| **审核信息** | | | |
| checker | INT(FK) | 审核人ID | 287 |
| checkerName | VARCHAR | 审核人名称 | "赵欣怡Teresa" |
| checkTime | BIGINT(ms) | 审核时间 | 1772099508000 |
| adjustComment | VARCHAR | 审核意见 | "" |
| deprecated | BOOLEAN | 是否废弃 | false |
| remark | VARCHAR | 调整原因 | "25暑转26寒" |

#### 调整类型（adjustType）枚举

| 值 | 说明 | 典型场景 |
|----|------|----------|
| 1 | 增加课时数&学费 | 追加购课 |
| 2 | 减少课时数&学费情况A | 常规退课退费 |
| 3 | 减少课时数&学费情况B | 部分退课 |
| 4 | 减少课时数&学费情况C | 特殊退课 |
| 5 | 减少课时数&学费情况D | 待定 |
| 6 | 减少课时数&学费情况X | 异常处理 |
| 7 | 增加or减少-预收款-课时&学费 | **最常见**：转课（跨学期/跨科目） |

#### 调整方式（adjustGateway）枚举

| 值 | 代码 | 说明 |
|----|------|------|
| 1 | F1 | 手动修正-作废订单（订单校区） |
| 2 | F2 | 手动修正-课时调整（实时校区） |
| 3 | F3 | 批量修正-后台处理（实时校区） |
| 4 | F4 | 手动修正-矫正退款 |
| 5 | F5 | 手动修正-转课转出（实时校区） |
| 6 | F6 | 手动修正-转课转入（实时校区） |
| 8 | F8 | 手动修正-内部转移（实时校区）（已停用） |

#### 转课流程分析

从样本数据可观察到典型的跨学期转课操作（remark: "25暑转26寒"）：

```
步骤1: 在25暑学期创建「减少」记录 (adjustGateway=5=转出)
  - initPeriod=30, finalPeriod=29, operatePeriod=-1
  - 学费不变（initTuition=finalTuition=1965.67），单价重算

步骤2: 在26寒学期创建「增加」记录 (adjustGateway=6=转入)
  - initPeriod=20, finalPeriod=21, operatePeriod=+1
  - 学费不变（operateTuition=0），单价重算

两条记录同时提交、同时审核（checkTime 相同）
```

**重要发现**：转课操作会改变两个学期的课时单价（finalUnitPrice ≠ initUnitPrice），因为总学费不变但课时数变化了。

---

### 2.8 classes_homework（作业表）

**来源 API**: `GET /admin-api/classes/homework/page`
**总数据量**: 941 条

| 字段名 | 类型 | 说明 | 值样本 |
|--------|------|------|--------|
| id | INT | 作业主键 | 8534 |
| scheduleId | INT(FK) | 关联排课 | → classes_schedule.id |
| classesId | INT(FK) | 关联班级 | → classes_info.id |
| title | VARCHAR | 作业标题 | "2026-02-09 星期一 作业 C2-S3-L3&L4" |
| content | TEXT(HTML) | 作业内容（富文本） | HTML格式的课堂分享与作业要求 |
| sampleText | TEXT | 示范文本 | null |
| **展示开关** | | | |
| showContent | BOOLEAN | 显示内容 | true |
| showVideo | BOOLEAN | 显示视频 | true/false |
| showImage | BOOLEAN | 显示图片 | false |
| showVoice | BOOLEAN | 显示音频 | false |
| **提交要求** | | | |
| requireVideo | BOOLEAN | 要求提交视频 | true |
| requireImage | BOOLEAN | 要求提交图片 | false |
| requireVoice | BOOLEAN | 要求提交音频 | false |
| allowSample | BOOLEAN | 允许示范 | false |
| publicly | BOOLEAN | 是否公开 | true |
| **关联数据** | | | |
| studentList | VARCHAR | 学生ID列表（逗号分隔） | "249,1795,1823" |
| videoList | VARCHAR | 示范视频URL | "https://statics.beloveddrama.com/homework/..." |
| audioList | VARCHAR | 音频URL | null |
| imgList | VARCHAR | 图片URL | null |
| expiryDate | DATE | 截止日期 | [2026, 2, 10] |
| **统计** | | | |
| unreadCount | INT | 未读数 | 0 |
| readCount | INT | 已读数 | 0 |
| doneCount | INT | 已完成数 | 2 |
| undoneCount | INT | 未完成数 | 1 |
| correctCount | INT | 批改数 | 0 |
| status | INT | 作业状态 | 0 |
| **内嵌排课对象** | | | |
| schedule | OBJECT | 关联排课详情 | 含 type, scheduleDate, startTime, endTime, deduct, benefit 等 |
| classesName | VARCHAR | 班级名称 | "东莞校区2026寒..." |
| teacherName | VARCHAR | 教师名称 | "张静如Ruby" |
| lastNoticeTime | BIGINT(ms) | 最后通知时间 | |

---

## 3. 课时计费模型

### 3.1 课时扣费公式

```
每节课学生扣课时 = schedule.deduct                    （如 2 或 3）
每节课学生获赠课时 = schedule.benefit                  （如 1 或 1.5）
每节课学生实际消耗课时 = deduct - benefit              （如 2-1=1 或 3-1.5=1.5）

每节课学生扣学费 = deductTuition = unitPrice × deduct  （按购课单价计算）

排课总扣课时 = (studentsCount - missedCount) × deduct
排课总扣学费 = totalTuition = Σ(每个出勤学生的 deductTuition)
```

### 3.2 课时余额变化追踪

考勤记录中的快照字段提供了课时余额的变化链条：

```
购课时:  period=30, tuition=1965.67, unitPrice=65.52
  ↓ 上第1节课 (deduct=2)
考勤快照: snapPeriodRemains=28, snapTuitionRemains=1834.63
  ↓ 上第2节课 (deduct=2)
考勤快照: snapPeriodRemains=26, snapTuitionRemains=1703.59
  ↓ ...
  ↓ 课时调整 (operatePeriod=+1)
调整后: period=31, tuition=1965.67, unitPrice=63.41（重算）
```

### 3.3 课时余额变更日志类型（class_hour_log_type）

| 值 | 说明 | 触发时机 |
|----|------|----------|
| 1 | 考勤 | 点名扣课时 |
| 2 | 购课 | 下单付款后增加课时 |
| 3 | 调整 | 课时调整审批通过 |
| 6 | 订正 | 手动修正错误 |

---

## 4. 教务页面与路由映射

### 4.1 通过权限 API 发现的真实路由

| 功能页面 | 真实路由 | 主要 API |
|----------|---------|----------|
| 班级信息管理 | `/classes/classes-info` | `classes/info/page` |
| 排课管理(批量) | `/classes/attendance-manage/schedule/batch` | `classes/schedule/page/detail` |
| 点名--未记录 | `/classes/attendance-manage/attendance-query` | `classes/schedule/page/attendance/tbd` |
| 点名--完毕 | `/classes/attendance-manage/attendance-done` | `classes/schedule/page/attendance/summary` |
| 请假列表&点名 | `/classes/leave/leave-list` | `classes/attendance/page/detail` |
| 补课点名&记录 | `/classes/leave/remedial-list` | `classes/remedial/page/detail` |
| 报名办理 | `/student/order/index` | `product/spu/list-all-simple` |
| 报读列表 | `/student/enroll-list` | 待探测 |
| 课时调整审批 | `/student/adjust-service/class-hour-adjust-check` | `student/class-hour-adjust/page` |
| 学生课时修正管理 | `/student/class-hour-adjust` | `student/class-hour-adjust/page` |
| 人脸考勤 | `/classes/recognition/roll-call` | 待探测 |
| 作业管理 | `/classes/homework/homework-list` | `classes/homework/page` |

---

## 5. 字典枚举汇总

### 5.1 教务相关字典类型

| 字典类型 | 值数量 | 说明 |
|----------|--------|------|
| classes_status | 4 | 班级状态（待开课→开课中→已结课） |
| classes_type | 4 | 班级类型（普通班/一对一/体验班/其它） |
| classes_student_status | 8 | 学生在班状态（未就读→在读→暂停→已退出/退费/调班） |
| classes_student_tag | 4 | 学生标签（AK/BM/CG/FS） |
| classes_attendance_status | 6 | 考勤状态（未点名→到课/迟到/请假/缺课/已补课） |
| classes_attendance_gateway | 3 | 记录方式（人脸/手动/自动） |
| classes_remedial_type | 7 | 补课类型（待补课→已补课/不补课/单独补/当月补等） |
| classes_stage_tag | 4 | 阶段标签（一期~四期） |
| classes_annual_tag | 12 | 年度标签（KP1/KP2/KP3/SD1/SD1E/SD2/LD3/LD1E/LD2/TL1/TL2/TL3） |
| classes_tag_type | 3 | 标签类型（课程细分/上课时段/名称存档） |
| classroom_status | 2 | 教室状态（正常/暂停） |
| class_hour_adjust_type | 7 | 课时调整类型 |
| class_hour_adjust_way | 7 | 课时调整方式 |
| class_hour_adjust_check_status | 6 | 审核状态 |
| class_hour_log_type | 4 | 课时日志类型 |
| class_max_students | 6 | 满班人数选项 |
| class_min_students | 3 | 最低开班人数 |
| class_seats | 6 | 座位数选项 |
| class_target_hours | 5 | 目标课时选项 |
| class_time_period | 40+ | 上课时段（春秋/寒暑 × 多时段） |
| course_season | 60+ | 学期列表（2016~2033 × 春/夏/秋/冬） |
| course_grade | 3 | 年级（二/三/四年级） |

### 5.2 课程级别体系（classes_annual_tag）

从 annualTag 枚举和班级命名中推断出课程级别体系：

| 前缀 | 含义（推测） | 级别 |
|------|-------------|------|
| KP | Kids Performance 儿童表演 | KP1, KP2, KP3 |
| SD | Stage Drama 舞台戏剧 | SD1, SD1E, SD2 |
| LD | Literary Drama 文学戏剧 | LD1E, LD2, LD3 |
| TL | Theatre Lab 剧场实验 | TL1, TL2, TL3 |

在班级命名中使用缩写：K=Kids, A/B/C/P/T 对应不同年龄段和级别。

---

## 6. 上课时段模型

### 6.1 时段编码规则

class_time_period 字典中有 40+ 个时段，编码规则：

- **CQSD**: 春秋时段（周末 + 周中晚上）
- **HSSD**: 寒暑时段（全天候）

格式：`{类型}{编号}`

| 时段 | 春秋（CQSD） | 寒暑（HSSD） |
|------|-------------|-------------|
| 01 | 周六08:30/09:00 | 上午08:30/09:00 |
| 02 | 周六10:30/10:45 | 上午10:30/10:45 |
| 03 | 周六14:00/14:30 | 下午14:00/14:30 |
| 04 | 周六16:00/16:30 | 下午16:00/16:30 |
| 05 | 周日08:30/09:00 | 下午17:00/17:30 |
| 06 | 周日10:30/10:45 | 晚上19:00/19:30 |
| 07 | 周日14:00/14:30 | - |
| 08 | 周日16:00/16:30 | - |
| 09-16 | 周二~周五 放学后 | - |
| 17-20 | 周六日 晚间 | - |

每个编号有两个时间变体（如 CQSD01 对应 08:30-10:00 和 09:00-10:30），适配不同校区的时间安排。

---

## 7. 人脸识别考勤系统

### 7.1 学生人脸数据

从 studentInfo 中发现了完整的人脸识别体系：

| 字段 | 说明 | 值样本 |
|------|------|--------|
| faceDbName | 人脸库名称 | "Beloved_main_1" |
| faceEntityId | 人脸实体ID（UUID） | "a4b72114_6552_4a20_bacb_ea49a6f9cecc" |
| faceId | 人脸ID（数字） | "245348964" |
| personFaceId | 人员人脸ID | "6224059975868635884" |
| faceVerifyImage | 人脸验证照片 | statics.beloveddrama.com/student/verifyImage/... |
| twins | 是否双胞胎 | false（双胞胎需特殊处理人脸识别） |

### 7.2 考勤记录方式

- `recordGateway=1` (人脸)：学生到校后通过人脸识别设备自动打卡
- `recordGateway=2` (手动)：教师在系统中手动标记考勤状态
- `recordGateway=3` (自动)：系统自动处理（如课程结束后未点名的自动标记为缺课）

从样本数据看，请假记录的 `recordGateway=3`（自动），说明请假可能是提前申请后系统自动标记。

---

## 8. 设计观察与新系统建议

### 8.1 数据模型问题

1. **班级命名规则过于复杂**：全名包含 8 个信息维度，新系统应使用结构化字段替代，仅保留简短显示名
2. **时间字段混用数组和时间戳**：scheduleDate 用 `[2026,2,10]` 数组，startTime 用 `[15,30]` 数组，createTime 用毫秒时间戳——三种时间表示并存
3. **考勤与排课的冗余关联**：attendance 中同时保存了 classesId、courseId、scheduleId，且有完整的 schedule 和 scheduleInfo 两个嵌套对象（结构几乎相同）
4. **学生课时缺乏版本控制**：课时余额的历史变化依赖考勤快照和调整记录拼接，没有独立的余额变更日志表
5. **人脸数据直接存储在学生表**：人脸数据应独立为关联表，支持多人脸照片和设备绑定

### 8.2 业务逻辑复杂度

1. **课时调整系统过于复杂**：7种类型 × 7种方式的组合矩阵，实际业务可简化为：增加、减少、转出、转入 四种操作
2. **补课流程碎片化**：7种补课状态，部分状态语义重叠（如"待补课"与"补课待上课"的区别不清晰）
3. **deduct/benefit 赠课机制**：对用户不透明，新系统建议改为「购X课时送Y课时」的直观模型

### 8.3 新系统设计建议

1. **班级使用结构化字段**：`dept_id` + `season_tag` + `course_level` + `teacher_id` + `classroom_id` + `display_name`
2. **统一时间表示**：全部使用 ISO 8601 或 Unix 时间戳
3. **引入课时变更日志表**：`class_hour_log(student_id, type, delta, balance_after, ref_id, created_at)`，支持完整审计
4. **简化补课为两步流程**：请假 → 安排补课 → 补课完成/取消
5. **简化课时调整为四种操作**：增加(add)、减少(deduct)、转出(transfer_out)、转入(transfer_in)，审批流统一
6. **人脸数据独立存储**：`student_face(student_id, provider, external_id, verify_image, is_active)`

---

## 9. API 路由汇总

### 9.1 教务模块 API

| 方法 | 路由 | 说明 |
|------|------|------|
| GET | `/admin-api/classes/info/page` | 班级列表 |
| GET | `/admin-api/classes/schedule/page/detail` | 排课列表（含详情） |
| GET | `/admin-api/classes/schedule/page/attendance/tbd` | 待点名排课 |
| GET | `/admin-api/classes/schedule/page/attendance/summary` | 已点名排课 |
| GET | `/admin-api/classes/attendance/page/detail` | 考勤记录（含请假） |
| GET | `/admin-api/classes/remedial/page/detail` | 补课记录 |
| GET | `/admin-api/classes/homework/page` | 作业列表 |
| GET | `/admin-api/student/class-hour-adjust/page` | 课时调整记录 |

### 9.2 关联模块 API

| 方法 | 路由 | 说明 |
|------|------|------|
| GET | `/admin-api/student/class-hour/page` | 学生课时列表 |
| GET | `/admin-api/student/enroll/page` | 报读列表 |
| GET | `/admin-api/product/spu/list-all-simple` | 课程产品列表 |
| GET | `/admin-api/system/dict-data/list-all-simple` | 字典数据 |
