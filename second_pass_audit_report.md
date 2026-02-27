# Phase 1 二次审查报告

> 生成时间：2026-02-27
> 目的：基于首轮逆向成果，系统化探测所有遗漏的路由、表、字段和业务逻辑

## 1. 审查概要

| 指标 | 数值 |
|------|------|
| 探测的页面路由 | 42 个 |
| 捕获的 API 调用 | 167 个 |
| 新发现有效数据端点 | 25 个 |
| 新发现/完善的表结构 | 18+ 个 |
| 新发现数据总量 | 100,000+ 条记录 |

## 2. 新发现的业务实体与数据结构

### 2.1 销售漏斗中间环节（全新发现）

#### 📋 marketing_follow（沟通记录）— 707 条
| 字段 | 类型 | 说明 |
|------|------|------|
| id | BIGINT | 主键 |
| studentId | BIGINT | 关联学生 |
| deptId | BIGINT | 校区 |
| categoryId | BIGINT | 课程分类(如65=英语) |
| contactType | TINYINT | 联系方式：1=电话, 2=微信, 3=到访, 4=面谈 |
| intention | TINYINT | 意向度：1-5 |
| followUpProgress | TINYINT | 跟进阶段(nullable) |
| detail | TEXT | 沟通详情文本 |
| result | VARCHAR | 跟进结果 |
| followTime | BIGINT | 跟进时间(毫秒时间戳) |
| booked | BOOLEAN | 是否已预约 |
| imgList | TEXT | 图片列表(JSON?) |
| noticeTime | BIGINT | 提醒时间 |
| remark | VARCHAR | 备注 |
| createTime | BIGINT | 创建时间 |
| creatorName | VARCHAR | 创建人姓名(冗余) |
| **student** | Object | 关联学生信息(嵌入) |

**业务洞察**：沟通记录是销售漏斗的核心追踪实体，每次跟进都记录联系方式、意向度、详细内容。`booked` 标记是否约访成功。

#### 📋 marketing_visit（到访记录）— 756 条
| 字段 | 类型 | 说明 |
|------|------|------|
| id | BIGINT | 主键 |
| userId | BIGINT | 家长用户ID |
| studentId | BIGINT | 学生ID |
| deptId | BIGINT | 到访校区 |
| visitedTime | BIGINT | 到访时间 |
| startTime | BIGINT | 体验课开始时间 |
| endTime | BIGINT | 体验课结束时间 |
| validTurn | BOOLEAN | 是否有效到访 |
| nickname | VARCHAR | 学生昵称 |
| dayOfBirth | Array[3] | 生日 [年,月,日] |
| parentName | VARCHAR | 家长姓名 |
| parentRelation | VARCHAR | 家长关系 |
| parentProfession | VARCHAR | 家长职业 |
| **questionnaire** | TEXT(JSON) | 到访问卷(核心!) |
| remark | VARCHAR | 备注 |
| createTime | BIGINT | 创建时间 |
| creatorName | VARCHAR | 创建人 |
| **studentInfo** | Object | 学生基本信息(嵌入) |
| **studentDetail** | Object | 学生详细信息(嵌入) |
| **leads** | Object | 关联线索完整信息(嵌入) |
| salesUserName | VARCHAR | 课程顾问 |
| telemarketingUserName | VARCHAR | 电话销售 |
| marketerUserName | VARCHAR | 市场人员 |
| referralNames | VARCHAR | 转介绍人 |

**questionnaire JSON 结构**：
```json
{
  "source": "活动",           // 获客来源
  "phonics": "是",            // 是否有拼音基础
  "purpose": ["兴趣", "提高成绩", "提高口语", "为升学做准备"],  // 学习目的(多选)
  "freeTime": ["周一至周五的17:00-21:00"],  // 空闲时间
  "experience": true          // 是否有戏剧经历
}
```

**业务洞察**：到访记录不仅是简单的签到，还包含体验课时段安排(`startTime`/`endTime`)和结构化问卷数据。`validTurn` 标记有效到访用于转化率计算。到访页面的搜索支持 `referralType`（区分正常到访和转介绍到访）和 `duration`（有效期过滤）。

### 2.2 报名入学流程

#### 📋 student_class_hour（学生课时余额）— 26,138 条 ⭐ 关键发现
| 字段 | 类型 | 说明 |
|------|------|------|
| id | BIGINT | 主键 |
| studentId | BIGINT | 学生ID |
| userId | BIGINT | 家长用户ID |
| leadsId | BIGINT | 线索ID |
| deptId | BIGINT | 校区 |
| **periodType** | TINYINT | 课时类型：1=正价, 2=? |
| **orderId** | BIGINT | 来源订单ID |
| **orderItemId** | BIGINT | 来源订单项ID |
| **seasonTag** | VARCHAR | 学期标签(如"2026_summer") |
| courseTag | VARCHAR | 课程标签 |
| **rootCategoryId** | BIGINT | 课程大类ID(如65=英语) |
| **courseId** | BIGINT | 具体课程ID |
| **period** | INT | 总课时数 |
| **periodRemains** | INT | 剩余课时数 |
| **tuition** | DECIMAL | 总学费(元) |
| **tuitionRemains** | DECIMAL | 剩余学费(元) |
| **unitPrice** | DECIMAL | 单课时单价(元) |
| deprecated | BOOLEAN | 是否作废 |
| remark | VARCHAR | 备注 |
| createTime | BIGINT | 创建时间 |
| studentInfo | Object | 学生信息(嵌入) |
| studentClasses | Object | 班级信息(嵌入) |
| sellerName | VARCHAR | 销售姓名 |
| enrollTag | VARCHAR | 报读标签 |

**关键发现**：
1. `student_class_hour` 就是"报读"的实际数据表——每购买一个课程包，就生成一条课时记录
2. "报名办理"页面是**创建操作页面**（加载课程列表+支付配置），不是列表页
3. "报读列表"页面可能直接展示 student_class_hour 数据（按校区+课程分类过滤）
4. **金额单位是元**（不是分！），如 tuition=1867.64, unitPrice=62.25
5. 同一订单可生成多条课时记录（不同 seasonTag 和 courseId）

#### 📋 student_detail（学生详情补充表）— 与 student_info 分离
| 字段 | 类型 | 说明 |
|------|------|------|
| studentId | BIGINT | 学生ID(FK→student_info) |
| mobile | VARCHAR | 手机号 |
| wechatId | VARCHAR | 微信号 |
| primarySchool | VARCHAR | 小学 |
| middleSchool | VARCHAR | 中学 |
| highSchool | VARCHAR | 高中 |
| nurserySchool | VARCHAR | 幼儿园 |
| grade | VARCHAR | 年级 |
| parentName | VARCHAR | 家长姓名 |
| parentRelation | VARCHAR | 家长关系 |
| parentProfession | VARCHAR | 家长职业 |
| parentIdNo | VARCHAR | 家长身份证 |
| parentIdType | VARCHAR | 证件类型 |
| classes | VARCHAR | 班级("0"=未分班) |
| areaId | BIGINT | 地区ID |
| detailAddress | VARCHAR | 详细地址 |

**关键发现**：学生信息存储分为两张表：
- `student_info`：基础信息(姓名/昵称/头像/手机/性别/生日/人脸数据)
- `student_detail`：扩展信息(学校/年级/家长信息/地址)

#### 📋 student_info_modify（信息修改记录）— 3,486 条
| 字段 | 类型 | 说明 |
|------|------|------|
| id | BIGINT | 主键 |
| studentId | BIGINT | 学生ID |
| name | VARCHAR | 修改后姓名(null=未改) |
| originName | VARCHAR | 原始姓名 |
| mobile | VARCHAR | 修改后手机号 |
| originMobile | VARCHAR | 原始手机号 |
| originProfile | TEXT | 修改前完整 StudentInfoDO 序列化字符串 |
| type | TINYINT | 修改类型：1=信息修改 |
| status | TINYINT | 审批状态 |
| checker | VARCHAR | 审批人 |
| checkerId | BIGINT | 审批人ID |
| createTime | BIGINT | 创建时间 |

**业务洞察**：学生关键信息(姓名/手机号)修改需要审批流，`originProfile` 保存修改前的完整快照（Java 序列化格式 `StudentInfoDO(super=BaseDO(...))`）。

### 2.3 优惠体系完整结构（全新发现）

#### 📋 promotion_course_concession（优惠券模板）— 2 条
| 字段 | 类型 | 说明 |
|------|------|------|
| id | BIGINT | 主键 |
| name | VARCHAR | 模板名称(如"满2000减500优惠券") |
| description | VARCHAR | 描述 |
| lifespanType | TINYINT | 有效期类型：1=固定日期 |
| startDate | DATE | 开始日期 |
| endDate | DATE | 结束日期 |
| concessionType | TINYINT | 优惠类型：1=满减 |
| allowParallel | BOOLEAN | 是否允许叠加 |
| fullAmount | INT | 满减门槛(元) |
| fullPeriod | INT | 满课时门槛 |
| deductAmount | INT | 减免金额(元) |
| discount | DECIMAL | 折扣率(如0.99) |
| deptIds | VARCHAR | 适用校区(null=全部) |
| commonUse | BOOLEAN | 是否通用 |
| createTime | BIGINT | 创建时间 |

#### 📋 promotion_course_concession_plan（优惠券申请）— 6 条
| 字段 | 类型 | 说明 |
|------|------|------|
| id | BIGINT | 主键 |
| concessionId | BIGINT | 关联优惠券模板(nullable) |
| deptId | BIGINT | 校区 |
| name | VARCHAR | 申请名称 |
| studentList | TEXT(JSON) | 申请学生列表 `[{"姓名":"xx","手机号码":"13..."}]` |
| studentCount | INT | 学生数 |
| count | INT | 每人份数 |
| content | VARCHAR | 申请说明 |
| checker | VARCHAR | 审批人 |
| checkerId | BIGINT | 审批人ID |
| checkerComment | VARCHAR | 审批意见 |
| status | TINYINT | 状态：1=待审核, 2=已通过, 3=已拒绝 |
| fullAmount/concessionType/deductAmount/discount/endDate | — | 复制自模板的优惠参数 |
| createTime | BIGINT | 创建时间 |

#### 📋 promotion_course_user_concession（用户优惠券）— 104 条
| 字段 | 类型 | 说明 |
|------|------|------|
| id | BIGINT | 主键 |
| name | VARCHAR | 优惠券名称 |
| studentId | BIGINT | 持有学生 |
| orderId | BIGINT | 使用订单(null=未使用) |
| concessionId | BIGINT | 来源模板 |
| **status** | TINYINT | 1=待使用, 2=已使用, 3=已过期 |
| startDate/endDate | DATE | 有效期 |
| concessionType/allowParallel | — | 优惠参数(复制自模板) |
| fullAmount/deductAmount/discount | — | 优惠金额参数 |
| deptId | BIGINT | 适用校区 |
| beforePrice | INT | 使用前价格(分?) |
| discountPrice | INT | 优惠金额(分?) |
| sellerName | VARCHAR | 使用时的销售 |
| content | VARCHAR | 优惠说明 |
| dealTime | BIGINT | 使用时间 |
| payTime | BIGINT | 支付时间 |
| createTime | BIGINT | 创建时间 |

#### 📋 promotion_code（优惠码）— 10,825 条 ⭐ 大量数据
| 字段 | 类型 | 说明 |
|------|------|------|
| id | BIGINT | 主键 |
| **code** | VARCHAR(8) | 优惠码(8位十六进制，如"1A18DD28") |
| **batchId** | UUID | 批次ID(同一批生成的码) |
| managerId | BIGINT | 生成人ID |
| manager | VARCHAR | 生成人姓名 |
| concessionType | TINYINT | 优惠类型：1=满减 |
| fullAmount | INT | 满减门槛(元) |
| deductAmount | INT | 减免金额(元) |
| discount | DECIMAL | 折扣率 |
| endDate | DATE | 过期日期 |
| **status** | TINYINT | 1=待使用, 2=已使用 |
| orderId | BIGINT | 使用订单(null=未使用) |
| sellerId | BIGINT | 使用时销售 |
| sellerName | VARCHAR | 销售姓名 |
| studentId | BIGINT | 使用学生 |
| deptId | BIGINT | 适用校区 |
| userId | BIGINT | 生成关联用户 |
| remark | VARCHAR | 备注(如"2099课时包专用星河城校区") |
| beforePrice | INT | 使用前价格(元) |
| discountPrice | INT | 优惠金额(元) |
| content | VARCHAR | 优惠说明 |
| dealTime | BIGINT | 使用时间 |
| payTime | BIGINT | 支付时间 |
| orderCreateTime | BIGINT | 订单创建时间 |
| createTime | BIGINT | 创建时间 |
| creatorName | VARCHAR | 创建人 |

**业务洞察**：优惠码是批量生成的(batchId相同)，每个码绑定一个校区，使用后记录订单和销售信息。remark 中嵌入了适用范围。这是最活跃的优惠渠道(10,825条 vs 104条优惠券)。

### 2.4 财务审计与支付核对

#### 📋 finance_process_audit_rule（审计规则）— 1 条
| 字段 | 类型 | 说明 |
|------|------|------|
| id | BIGINT | 主键 |
| name | VARCHAR | 规则名称(如"课时修正通用规则") |
| deptId | BIGINT | 适用校区(null=全部) |
| general | BOOLEAN | 是否通用规则 |
| auditProcessType | TINYINT | 审计流程类型：1=课时修正 |
| deprecated | BOOLEAN | 是否作废 |
| **expression** | TEXT(JSON) | 审批链定义 |
| remark | VARCHAR | 备注 |
| createTime | BIGINT | 创建时间 |

**expression 结构**：
```json
[
  {"userId": 248, "auditType": 40, "sort": 0},  // 第一级审核
  {"userId": 1, "auditType": 10, "sort": 1},     // 第二级审核
  {"userId": 284, "auditType": ..., "sort": 2}   // 第三级审核
]
```

#### 📋 trade_order_supervise_pay（第三方支付核对）— 15,180 条
| 字段 | 类型 | 说明 |
|------|------|------|
| id | BIGINT | 主键 |
| orderId | BIGINT | 订单ID |
| orderNo | VARCHAR | 订单号 |
| paymentNo | VARCHAR | 支付流水号(监管平台) |
| payTime | BIGINT | 支付时间 |
| payPrice | INT | 支付金额(分) |
| image | VARCHAR | 支付截图(单张，旧字段) |
| **imageList** | TEXT | 支付截图列表(多张URL) |
| **platform** | VARCHAR | 监管平台代码(如"025DFP") |
| platformName | VARCHAR | 平台名称 |
| seller | VARCHAR | 销售姓名 |
| sellerId | BIGINT | 销售ID |
| content | VARCHAR | 备注 |
| **checkStatus** | TINYINT | 核对状态：1=待核对 |
| checker | VARCHAR | 核对人 |
| checkComments | VARCHAR | 核对意见 |
| checkTime | BIGINT | 核对时间 |
| createTime | BIGINT | 创建时间 |

#### 📋 pay_reconciliation_record（对账记录）— 6,785 条
| 字段 | 类型 | 说明 |
|------|------|------|
| id | BIGINT | 主键 |
| **tradeNo** | VARCHAR | 第三方交易号(如微信流水号) |
| **orderNo** | VARCHAR | 内部订单号(格式不同于系统订单号) |
| bizType | VARCHAR | 业务类型："收入"/"支出" |
| productName | VARCHAR | 商品名称 |
| orderCreateTime | BIGINT | 订单创建时间 |
| finishTime | BIGINT | 完成时间 |
| payAccount | VARCHAR | 支付账户 |
| **totalAmount** | DECIMAL | 总金额(元) |
| **receivedAmount** | DECIMAL | 实收金额(元) |
| **fee** | DECIMAL | 手续费(元) |
| alipayDiscount | DECIMAL | 支付宝优惠 |
| merchantDiscount | DECIMAL | 商户优惠 |
| note | VARCHAR | 结算备注(含金额和手续费明细) |
| hidden | BOOLEAN | 是否隐藏 |
| **channel** | VARCHAR | 渠道: "wechat"/"alipay" |
| **payChannel** | INT | 支付渠道ID |
| payChannelName | VARCHAR | 渠道名称(如"024微信") |
| **rawData** | TEXT(JSON) | 原始对账数据(微信/支付宝原始字段) |
| remark | VARCHAR | 备注 |
| createTime | BIGINT | 创建时间 |

#### 📋 pay_app（支付应用配置）— 13 条
| 字段 | 类型 | 说明 |
|------|------|------|
| id | BIGINT | 主键 |
| name | VARCHAR | 应用名称(如"020微信+020支付宝") |
| status | TINYINT | 0=开启 |
| remark | VARCHAR | 备注 |
| orderNotifyUrl | VARCHAR | 订单回调URL |
| refundNotifyUrl | VARCHAR | 退款回调URL |
| **channelCodes** | Array | 支持的渠道代码列表 |
| createTime | BIGINT | 创建时间 |

**关键发现**：
- `orderNotifyUrl` 指向 `http://127.0.0.1:48080/app-api/trade/order/update-paid`（内网回调）
- `refundNotifyUrl` 指向 `https://api.beloveddrama.com/admin-api/pay/demo-order/update-refunded`

#### 📋 pay_notify（支付回调通知）— 16,262 条
| 字段 | 类型 | 说明 |
|------|------|------|
| id | BIGINT | 主键 |
| appId | BIGINT | 支付应用ID |
| type | TINYINT | 通知类型：1=支付成功 |
| dataId | BIGINT | 关联数据ID(payOrderId) |
| status | TINYINT | 10=成功 |
| merchantOrderId | BIGINT | 商户订单ID(trade_order.id) |
| nextNotifyTime | BIGINT | 下次通知时间 |
| lastExecuteTime | BIGINT | 最后执行时间 |
| notifyTimes | INT | 已通知次数 |
| maxNotifyTimes | INT | 最大通知次数(9) |
| notifyUrl | VARCHAR | 回调URL |
| createTime | BIGINT | 创建时间 |
| appName | VARCHAR | 应用名称(冗余) |

### 2.5 学生钱包系统

#### 📋 pay_wallet（学生钱包）
通过 `pay/wallet/get/by/student` API 获取：
| 字段 | 类型 | 说明 |
|------|------|------|
| id | BIGINT | 主键 |
| userId | BIGINT | 用户ID |
| studentId | BIGINT | 学生ID |
| userType | TINYINT | 用户类型 |
| **balance** | INT | 当前余额(分) |
| **totalExpense** | INT | 累计消费(分) |
| **totalRecharge** | INT | 累计充值(分) |
| **freezePrice** | INT | 冻结金额(分) |

### 2.6 班级管理补充

#### 📋 classes_teacher（班级教师关系）— 1,569 条
| 字段 | 类型 | 说明 |
|------|------|------|
| id | BIGINT | 主键 |
| classesId | BIGINT | 班级ID |
| userId | BIGINT | 教师用户ID |
| **type** | TINYINT | 角色类型：1=主讲, 2=助教 |
| remark | VARCHAR | 备注 |
| createTime | BIGINT | 创建时间 |

#### 📋 classes_tag（班级标签）— 6,467 条
| 字段 | 类型 | 说明 |
|------|------|------|
| id | BIGINT | 主键 |
| classesId | BIGINT | 班级ID |
| **tag** | VARCHAR | 标签值(如"a_voice") |
| **tagType** | TINYINT | 标签类型：1=课程细分类型 |
| remark | VARCHAR | 备注 |
| createTime | BIGINT | 创建时间 |

#### 📋 classes_schedule_interval（排课模板）— 1,808 条
| 字段 | 类型 | 说明 |
|------|------|------|
| id | BIGINT | 主键 |
| type | TINYINT | 模板类型 |
| classesId | BIGINT | 班级ID |
| courseId | BIGINT | 课程ID |
| startTime | Array[2] | 开始时间 [时,分] |
| endTime | Array[2] | 结束时间 [时,分] |
| teacherId | BIGINT | 教师ID |
| classroomId | BIGINT | 教室ID |
| assistantId | BIGINT | 助教ID |
| subjectId | BIGINT | 科目ID |
| **dayOfWeek** | TINYINT | 星期几(1-7) |
| dayOfWeekList | Array | 多日模板 |
| **intervalTimes** | INT | 间隔次数(周期) |
| remark | VARCHAR | 备注 |
| createTime | BIGINT | 创建时间 |

#### 📋 classes_course_info（课程信息）— 3 条
| 字段 | 类型 | 说明 |
|------|------|------|
| id | BIGINT | 主键 |
| name | VARCHAR | 课程名称 |
| description | VARCHAR | 描述 |
| rootCategoryId | BIGINT | 关联课程大类 |
| sort | INT | 排序 |
| hidden | BOOLEAN | 是否隐藏 |
| remark | VARCHAR | 备注 |
| createTime | BIGINT | 创建时间 |

#### 📋 classes_classroom_info（教室信息）— 12 条（东莞校区）
| 字段 | 类型 | 说明 |
|------|------|------|
| id | BIGINT | 主键 |
| name | VARCHAR | 教室名称(如"B教室") |
| deptId | BIGINT | 校区 |
| maxStudent | INT | 最大学生数 |
| maxStudentChild | INT | 最大幼儿数 |
| status | TINYINT | 状态：1=空闲, 2=使用中 |
| type | TINYINT | 教室类型 |
| alias | VARCHAR | 别名 |
| sort | INT | 排序 |
| proportion | DECIMAL | 占比 |
| maxOccupancy | INT | 最大占用数 |
| createTime | BIGINT | 创建时间 |

### 2.7 知识库与成长体系

#### 📋 student_badge_record（勋章记录）— 122 条
| 字段 | 类型 | 说明 |
|------|------|------|
| id | BIGINT | 主键 |
| categoryId | BIGINT | 勋章类别ID |
| categoryName | VARCHAR | 类别名称(冗余) |
| badgeId | BIGINT | 勋章ID |
| studentId | BIGINT | 学生 |
| studentName | VARCHAR | 学生名(冗余) |
| classesId | BIGINT | 关联班级 |
| classesName | VARCHAR | 班级名(冗余) |
| scheduleId | BIGINT | 关联排课 |
| scheduleDate | DATE | 上课日期 |
| homeworkId | BIGINT | 关联作业(nullable) |
| practiseId | BIGINT | 关联练习(nullable) |
| name | VARCHAR | 勋章名称(如"创意魔法师") |
| label | VARCHAR | 勋章标签 |
| description | VARCHAR | 勋章描述 |
| customText | VARCHAR | 自定义文本 |
| image | VARCHAR | 勋章图片URL |
| poster | VARCHAR | 海报URL |
| thumbnail | VARCHAR | 缩略图URL |
| teacherId | BIGINT | 颁发教师 |
| teacherName | VARCHAR | 教师名(冗余) |
| status | TINYINT | 状态 |
| remark | VARCHAR | 备注 |
| createTime | BIGINT | 创建时间 |

#### 📋 knowledge_badge_categories（勋章类别）— 22 条
两级树形结构(parentId=0为一级)：
- 一级类别：健、德、智、体、美、劳 等
- 二级类别：具备独特创造力、积极参与团队合作 等

#### 📋 knowledge_rectify_categories（成长待改进分类）— 19 条
两级树形结构：学习能力、行为习惯 等

### 2.8 小程序用户体系

#### 📋 member_user（家庭用户）— 19,595 条
| 字段 | 类型 | 说明 |
|------|------|------|
| id | BIGINT | 主键(=userId) |
| mobile | VARCHAR | 手机号 |
| nickname | VARCHAR | 昵称(=学生名) |
| name | VARCHAR | 姓名 |
| avatar | VARCHAR | 头像URL |
| sex | TINYINT | 性别 |
| email | VARCHAR | 邮箱 |
| status | TINYINT | 状态 |
| idNo | VARCHAR | 身份证号 |
| areaId/areaName | — | 地区 |
| birthday | DATE | 生日 |
| mark | VARCHAR | 备注 |
| tagIds/tagNames | Array | 标签 |
| levelId/levelName | — | 等级 |
| groupId | BIGINT | 分组 |
| point/totalPoint | INT | 积分 |
| socialUserId | BIGINT | 三方登录ID |
| registerIp | VARCHAR | 注册IP |
| loginIp/loginDate | — | 最后登录 |
| createTime | BIGINT | 创建时间 |

### 2.9 资源配置

#### 📋 showing_season（季度/学期限制配置）— 16 条
| 字段 | 类型 | 说明 |
|------|------|------|
| id | BIGINT | 主键(=dict_data.id) |
| label | VARCHAR | 显示标签(如"2028年") |
| value | VARCHAR | 值(如"2028_Y") |
| dictType | VARCHAR | 字典类型(course_showing_season) |
| status | TINYINT | 1=可见 |
| sort | INT | 排序 |

**业务洞察**：这实际上是对 dict_data 的一层包装，控制报名/排课时可选的学期范围。

## 3. 新发现的 API 端点

### 3.1 学生详情页面加载的 API 链
```
1. GET /student/info/get?id={studentId}         → 学生基本信息
2. GET /marketing/leads/get/by/student?id={id}   → 关联线索
3. GET /pay/wallet/get/by/student?studentId={}&userId={} → 钱包余额
4. GET /student/detail/get?id={studentId}        → 学生扩展信息
5. GET /classes/student/get/detail/by/student?queryAll=true&studentId={} → 班级关系
6. GET /student/class-hour/list/by/student?studentId={} → 课时余额列表
7. GET /student/referral/get/list/by/student?studentId={} → 转介绍关系
```

### 3.2 数据分析 API
```
GET  /marketing/leads/get/conversion/rate       → 成交转化率
GET  /marketing/visit/get/conversion/rate        → 到访转化率
GET  /student/tag-change-log/page               → 标签变更记录
POST /classes/statistic/student/period/all       → 课时统计(按校区+课程汇总)
POST /promotion/statistics/concession            → 优惠统计
GET  /student/class-hour-adjust/movement-overview → 课时调整动向
GET  /student/income-rectify/movement-overview   → 收入矫正动向
GET  /pay/reconciliation-record/get/frequently   → 频繁对账
GET  /achievement/report/setting                 → 报告配置
```

## 4. 数据规模更新

| 实体 | Phase 1 记录数 | 二次审查记录数 | 变化 |
|------|-------------|-------------|------|
| trade_order | 19,273 | 19,273+ | - |
| **student_class_hour** | 未统计 | **26,138** | ⭐ 新发现 |
| **member_user** | 未知 | **19,595** | ⭐ 新发现 |
| **pay_notify** | 未知 | **16,262** | ⭐ 新发现 |
| **trade_order_supervise_pay** | 未知 | **15,180** | ⭐ 新发现 |
| student_class_hour_adjust | 16,131 | 16,131 | - |
| **promotion_code** | 未知 | **10,825** | ⭐ 新发现 |
| **pay_reconciliation_record** | 未知 | **6,785** | ⭐ 新发现 |
| **classes_tag** | 未知 | **6,467** | ⭐ 新发现 |
| trade_order_discount_log | 4,729 | 4,731 | +2 |
| **student_info_modify** | 未知 | **3,486** | ⭐ 新发现 |
| classes_schedule | 2,130 | 2,130 | - |
| **classes_schedule_interval** | 未知 | **1,808** | ⭐ 新发现 |
| **classes_teacher** | 未知 | **1,569** | ⭐ 新发现 |
| classes_homework | 941 | 941 | - |
| marketing_visit | 未知 | **756** | ⭐ 新发现 |
| marketing_follow | 未知 | **707** | ⭐ 新发现 |
| trade_order_agreement | 615 | 615 | - |
| **student_badge_record** | 未知 | **122** | ⭐ 新发现 |
| **promotion_course_user_concession** | 未知 | **104** | ⭐ 新发现 |

## 5. 修订：表总数与分类

### Phase 1 识别的表：26 张
### 二次审查新增的表：~15 张
### 总计：~41 张业务表

**新增表分类：**

| 分类 | 新增表 | 数量 |
|------|--------|------|
| 销售管理 | marketing_follow, marketing_visit | +2 |
| 学生管理 | student_detail, student_info_modify, student_badge_record, student_referral | +4 |
| 优惠体系 | promotion_course_concession, promotion_course_concession_plan, promotion_course_user_concession, promotion_code | +4 |
| 支付财务 | trade_order_supervise_pay, pay_reconciliation_record, pay_notify, pay_wallet | +4 |
| 班级管理 | classes_teacher, classes_tag, classes_schedule_interval, classes_course_info | +4 |
| 知识库 | badge_categories, rectify_categories | +2 |
| 用户体系 | member_user | +1 |

## 6. 仍未探测到的模块（低优先级或无数据）

| 模块 | 原因 | 对新系统影响 |
|------|------|------------|
| 上课评价(classes/feedback) | 数据为空 | 低：可在新系统中重新设计 |
| 作业提交记录(homework-reply) | 数据为空(东莞校区) | 低：可按现有 homework 表推测 |
| 负向标签(behavior-rectify) | 数据为空 | 低：新功能 |
| 流程审计明细(process-audit) | 数据为空 | 低：新系统自建审计 |
| 动账监控/频繁支付 | 可能需要特殊权限 | 低：新系统自建 |
| 转化标签变更记录 | 数据为空 | 中：可从线索状态推测 |
| 调价申请 | 数据为空(可能已清理) | 中：优惠体系已完整 |

## 7. 关键业务逻辑修订

### 7.1 完整的销售漏斗流程
```
线索创建 → 沟通跟进(多次) → 约访(booked=true) → 到访登记(含问卷)
    → 体验课 → 成交(订单) → 合同签署 → 报名(生成课时) → 排班上课
```

### 7.2 "报名"的真实含义
- "报名办理"不是独立的数据表，而是**订单支付完成后的操作**
- 订单支付 → 自动/手动创建 `student_class_hour` 记录 → 这就是"报读"
- 每个 orderItem 对应一到多条 student_class_hour（按 seasonTag 拆分）

### 7.3 优惠体系完整链路
```
四种优惠机制（优先级从高到低）：
1. 组合优惠(promotion_course_combination) → 147个模板，直接在订单项中叠加
2. 优惠券(promotion_course_concession) → 2个模板 → 审批 → 发放104张 → 使用
3. 优惠码(promotion_code) → 批量生成10,825个 → 按校区分配 → 使用
4. 调价申请 → 人工审批的价格调整（目前数据为空）

叠加后：钱包抵扣(pay_wallet) → 最终支付
```

### 7.4 学生数据分层
```
student_info (基础)
  ├── student_detail (扩展：学校/年级/家长/地址)
  ├── marketing_leads (线索信息)
  ├── marketing_follow[] (沟通记录)
  ├── marketing_visit[] (到访记录)
  ├── pay_wallet (钱包余额)
  ├── student_class_hour[] (课时余额)
  ├── student_referral[] (转介绍关系)
  ├── student_badge_record[] (勋章)
  └── student_info_modify[] (修改审计)
```

## 8. 对 Phase 2 架构设计的影响

### 8.1 新增需要迁移的数据
- student_class_hour: 26,138 条（核心业务数据）
- member_user: 19,595 条（小程序用户）
- promotion_code: 10,825 条（优惠码）
- marketing_follow: 707 条
- marketing_visit: 756 条
- student_info_modify: 3,486 条

### 8.2 Prisma Schema 设计影响
1. **学生信息需要拆分为两张表**（info + detail），而非合并
2. **优惠体系需要 4 张独立表**（模板/申请/用户券/码），不能简化
3. **钱包是独立实体**（不是学生字段），需要单独的余额管理表
4. **排课模板(schedule_interval)** 应与排课记录(schedule)分离
5. **班级-教师是多对多关系**，需要中间表（含 type 字段区分主讲/助教）
6. **对账系统需要设计**：trade_order_supervise_pay + pay_reconciliation_record

### 8.3 金额单位澄清
| 表 | 字段 | 单位 |
|-----|------|------|
| trade_order | totalPrice/discountPrice/... | **分(INT)** |
| student_class_hour | tuition/unitPrice | **元(DECIMAL)** |
| pay_wallet | balance/totalExpense | **分(INT)** |
| pay_reconciliation_record | totalAmount/fee | **元(DECIMAL)** |
| promotion_code | fullAmount/deductAmount | **元(INT)** |
| promotion_course_concession | fullAmount/deductAmount | **元(INT)** |

**结论**：旧系统的金额单位确实不一致。新系统应统一使用**分(INT)**存储所有金额。
