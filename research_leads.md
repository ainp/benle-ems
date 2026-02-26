# 研究报告：销售线索管理模块（Phase 1 - 任务 4.1）

## 1. 系统概述

### 1.1 系统基础信息
- **系统名称**：本乐教务管理系统（本乐戏剧教育）
- **前端技术栈**：Vue 3 + Element Plus + Iconify（图标库）
- **前端 URL**：`https://ems.beloveddrama.com`
- **API 基础路径**：`https://api.beloveddrama.com/admin-api/`
- **架构风格**：基于 [yudao-cloud/yudao-ui-admin-vue3](https://github.com/YunaiV/yudao-cloud) 的二次开发（芋道源码）
- **多租户**：支持，通过 `tenant-id` Header 传递，当前租户 ID = 1，名称 = "本乐戏剧"

### 1.2 认证机制
- **认证方式**：Bearer Token（`Authorization: Bearer <accessToken>`）
- **登录流程**：
  1. `POST /system/captcha/get` — 获取滑块验证码（blockPuzzle 类型）
  2. `GET /system/tenant/get-id-by-name?name=本乐戏剧` — 通过租户名获取 tenant-id
  3. `POST /system/auth/login` — 提交 `{tenantName, username, password, rememberMe}`
  4. 返回 `{userId, accessToken, refreshToken, expiresTime}`
- **权限体系**：RBAC，当前测试账户为 `super_admin` 角色（userId=436, 吕金鉴）
- **请求头规范**：所有 API 请求需携带 `Authorization` 和 `tenant-id` Header

### 1.3 导航结构（侧边栏菜单）
| 一级菜单 | 描述 |
|---------|------|
| 首页 | 仪表盘 |
| 学生管理 | 学生信息、标签等 |
| **销售管理** | **线索、跟进、到访、成交（本报告重点）** |
| 班级管理 | 排班、课程 |
| 数据呈现 | 统计报表 |
| 教师辅助 | 教师工具 |
| 知识库 | 知识管理 |
| AI体验馆 | AI 功能 |
| 学生端管理 | 学生 App 后台 |
| 资源盘点 | 资源管理 |
| 课程中心 | 课程配置 |
| 订单中心 | 订单管理 |
| 支付管理 | 支付渠道 |
| 财务审计 | 财务相关 |
| 数据与推送 | 推送管理 |
| 系统管理 | 用户/角色/菜单/字典 |
| 基础设施 | 系统基建 |
| 公众号管理 | 微信公众号 |

### 1.4 销售管理子菜单
- 跨校查询
- **销售线索管理**（本报告核心）
- 沟通记录
- 到访录入&回访
- 成交&续费&报名
- 优惠申请列表（导8元课）

---

## 2. 销售线索管理模块深度分析

### 2.1 页面 URL
`/marketing/leads`

### 2.2 核心 API 端点

| API 端点 | 方法 | 描述 |
|---------|------|------|
| `/marketing/leads/page` | GET | 线索分页列表查询 |
| `/marketing/leads/get?id=xxx` | GET | 获取单条线索详情 |
| `/marketing/leads/create` | POST | 新增线索（推测） |
| `/marketing/leads/update` | PUT | 更新线索（推测） |
| `/system/dept/list-all-simple` | GET | 获取所有校区/部门列表 |
| `/system/dept/list-all-simple/by/user` | GET | 获取当前用户可访问的校区列表 |
| `/system/dict-data/list-all-simple` | GET | 获取所有字典数据（枚举值） |
| `/system/user/get?id=xxx` | GET | 获取用户详情 |
| `/student/tag/list/by/student?studentId=xxx` | GET | 获取学生标签列表 |

### 2.3 列表查询参数
```
GET /marketing/leads/page?
  pageNo=1
  &pageSize=15
  &campusIds[0]=120        // 校区 ID 数组
  &referralType=0          // 转介绍类型（0=无, 1=学生, 2=员工, 3=其他）
  &referralName=           // 转介绍人名称
```

**观察**：列表页默认不加载数据，必须先选择校区再搜索。当前东莞校区(id=120)有 **1735** 条线索。

### 2.4 列表页筛选条件
| 筛选字段 | 类型 | 说明 |
|---------|------|------|
| 校区 | 多选下拉 | 必选，映射 dept 列表 |
| 课程顾问 | 下拉 | 依赖校区选择 |
| 学生姓名 | 文本 | 模糊搜索 |
| 首要手机号码 | 文本 | |
| 主渠道 | 下拉 | leads_channel 字典 |
| 细分渠道 | 下拉 | detail_channel 字典 |
| 转介绍类型 | 单选 | 无/学生/员工/其他 |
| 钱包余额 | 文本 | |
| 创建人 | 文本 | |
| 创建时间 | 日期范围 | |
| 住宅小区 | 下拉 | |
| 班主任 | 下拉 | 依赖校区 |
| 跟进进度 | 下拉 | follow_up_progress 字典 |
| 阶段标签 | 下拉 | |
| 2099转化 | 下拉 | |
| 续费标签 | 下拉 | |
| 电话销售 | 下拉 | 依赖校区 |
| 地推人员 | 下拉 | 依赖校区 |

### 2.5 列表页表格列
校区、课程顾问、学生姓名、首要手机号码、与学生关系、主渠道、转介绍上线、细分渠道、小区、跟进进度、阶段标签、2099转化标签、续费标签、班主任、电话销售、地推人员、余额、创建人、创建时间、操作

### 2.6 操作按钮
- **详情**：打开详情页（触发 `leads/get` API）
- **编辑线索**：打开编辑弹窗
- **修改渠道**：修改渠道信息
- **新增**：打开新增弹窗
- **导出**：导出数据
- **批量修改跟进人员**：批量操作

---

## 3. 新增线索表单分析

### 3.1 表单结构
表单分为两个区块：

#### 区块一：学生基础信息录入
| 字段名 | 类型 | 必填 | 枚举值/说明 |
|--------|------|------|------------|
| 学生姓名 | text | ⭐是 | placeholder="请输入姓名" |
| 首要手机号码 | text | ⭐是 | placeholder="请输入手机号码" |
| 手机号地区 | radio | 否 | 大陆 / 🇭🇰香港 / 🇲🇴澳门 / 台湾 |
| 与学生关系 | select | ⭐是 | 父亲(dad) / 母亲(mom) — 可能还有更多选项 |
| 性别 | radio | ⭐是 | 未知(0) / 男(1) / 女(2) |
| 住宅小区 | select | ⭐是 | 大量选项，如"暂无（到访后or督查后修正）"、"珠江帝景"等 |
| 年级 | select | ⭐是 | 23 个选项（见下方枚举） |
| 班级 | text | ⭐是 | placeholder="请输入班级" |

#### 区块二：关联校区基础信息录入
| 字段名 | 类型 | 必填 | 枚举值/说明 |
|--------|------|------|------------|
| 校区 | select | 否 | 18 个校区（默认当前用户所属校区） |
| 课程顾问 | select | ⭐是 | 依赖校区选择，动态加载员工列表 |
| 班主任 | select | 否 | 依赖校区选择 |
| 电话销售 | select | 否 | 依赖校区选择 |
| 地推人员 | select | 否 | 依赖校区选择 |
| 主渠道 | select | ⭐是 | 7 个选项（见下方枚举） |
| 转介绍上线 | text | 否 | 输入学生姓名或手机号 |
| 转介绍人（学生） | select | 否 | 搜索型下拉 |
| 转介绍人（员工） | select | 否 | 搜索型下拉 |
| 转介绍人（其他） | text + checkbox | 否 | 自由文本 |
| 细分渠道 | select | 否 | 80 个选项（见下方枚举） |

### 3.2 编辑线索表单（与新增的差异）
编辑表单额外包含以下字段：
| 字段名 | 类型 | 说明 |
|--------|------|------|
| 跟进进度 | select | follow_up_progress 字典 |
| 阶段标签 | select | student_order_level_tag 字典 |
| 2099转化 | select | |
| 续费标签 | select | |
| 第三方平台 | select | |
| 董事长优惠类别 | select（出现两次） | |

---

## 4. 数据模型分析

### 4.1 线索实体（Leads）核心字段

基于 API 响应 `/marketing/leads/page` 分析：

| 字段名 | 类型 | 说明 | 示例值 |
|--------|------|------|--------|
| id | number | 线索 ID（主键） | 21732 |
| studentId | number | 关联学生 ID | 21894 |
| userId | number | 关联用户 ID | 20354 |
| intention | string? | 意向等级 | null |
| followUpProgress | number | 跟进进度（0=待跟进,1=跟进中,2=流失中,7=已失效） | 1 |
| detail | string? | 详情描述 | null |
| interestCourses | string? | 感兴趣课程 | null |
| campusId | number | 校区 ID | 120 |
| channel | string | 主渠道编码 | "OL", "PWI", "TMK" |
| detailChannel | string? | 细分渠道编码 | "14" |
| customChannel | string? | 自定义渠道 | null |
| initAttendanceDate | number? | 首次到访日期（时间戳） | null |
| lastAttendanceDate | number? | 最近到访日期 | null |
| lastOrderDate | number? | 最近下单日期 | null |
| residential | string? | 住宅小区 | null |
| consumedPeriod | number | 已消耗课时 | 0 |
| consumedOrderPeriod | number? | 已消耗订单课时 | null |
| telemarketingUserId | number? | 电话销售用户 ID | null |
| marketerUserId | number? | 地推人员用户 ID | null |
| salesUserId | number | 课程顾问用户 ID | 436 |
| classTeacherId | number? | 班主任用户 ID | null |
| salesSubUserId | number? | 副销售用户 ID | null |
| receptionistUserId | number? | 前台接待用户 ID | null |
| booked | boolean | 是否已预约 | false |
| registeredTime | number? | 报名时间 | null |
| leaveTime | number? | 离开时间 | null |
| remark | string? | 备注 | null |
| createTime | number | 创建时间（时间戳ms） | 1772080650000 |
| updateTime | number | 更新时间 | 1772080650000 |

**附加展示字段（非持久化，由后端 JOIN 返回）：**

| 字段名 | 类型 | 说明 |
|--------|------|------|
| studentName | string | 学生姓名 |
| mobile | string | 首要手机号 |
| mobileRelation | string | 与学生关系（dad/mom） |
| deptName | string | 校区名称 |
| referralNames | string? | 转介绍人名称 |
| creatorName | string | 创建人姓名 |
| salesUserName | string | 课程顾问姓名 |
| classTeacherName | string? | 班主任姓名 |
| salesSubUserName | string? | 副销售姓名 |
| marketerUserName | string? | 地推人员姓名 |
| telemarketingUserName | string? | 电话销售姓名 |
| balance | number? | 钱包余额 |
| achievementTagList | array? | 业绩标签列表 |
| classesList | array? | 班级列表 |
| studentInfo | object | 嵌套的学生完整信息 |

### 4.2 学生实体（StudentInfo）核心字段

基于线索 API 响应中的 `studentInfo` 嵌套对象分析：

| 字段名 | 类型 | 说明 | 示例值 |
|--------|------|------|--------|
| id | number | 学生 ID（主键） | 21894 |
| userId | number | 关联系统用户 ID | 20354 |
| name | string | 学生姓名 | "自动化线索B" |
| nickname | string? | 昵称 | null |
| avatar | string? | 头像 URL | null |
| faceDbName | string? | 人脸库名称 | null |
| faceEntityId | string? | 人脸实体 ID | null |
| faceId | string? | 人脸 ID | null |
| personFaceId | string? | 人员人脸 ID | null |
| faceVerifyImage | string? | 人脸验证图片 | null |
| twins | boolean | 是否双胞胎 | false |
| customAvatar | boolean | 是否自定义头像 | false |
| mobile | string | 手机号 | "13603079998" |
| mobileRelation | string | 手机号与学生关系 | "dad" |
| subMobileList | array? | 副手机号列表 | null |
| idNo | string? | 身份证号 | null |
| idType | string? | 证件类型 | null |
| gender | number | 性别（0=未知,1=男,2=女） | 1 |
| dayOfBirth | number? | 出生日期 | null |
| tag | string? | 标签 | null |
| remark | string? | 备注 | null |
| status | string? | 状态 | null |
| lastBindCode | string? | 最近绑定码 | null |
| wechatId | string? | 微信 ID | null |
| primarySchool | string? | 小学 | null |
| middleSchool | string? | 中学 | null |
| highSchool | string? | 高中 | null |
| nurserySchool | string? | 幼儿园 | null |
| grade | string? | 年级 | null |
| classes | string? | 班级 | null |
| tags | array? | 标签列表 | null |
| deptList | array? | 所属部门列表 | null |
| count | number? | 计数 | null |
| periodRemains | number? | 剩余课时 | null |
| tuitionRemains | number? | 剩余学费 | null |
| sellerName | string? | 销售姓名 | null |
| memberName | string? | 会员姓名 | null |
| memberMobile | string? | 会员手机 | null |
| socialUserId | number? | 社交用户 ID | null |
| createTime | number | 创建时间 | 1772080650000 |
| updateTime | number | 更新时间 | 1772080650000 |
| creator | string | 创建者 ID | "436" |
| creatorName | string | 创建者姓名 | "吕金鉴" |
| updater | string | 更新者 ID | "436" |
| deleted | boolean | 软删除标记 | false |

### 4.3 校区/部门实体（Dept）

| 字段名 | 类型 | 说明 | 示例值 |
|--------|------|------|--------|
| id | number | 部门 ID | 116 |
| name | string | 部门名称 | "吉大校区" |
| parentId | number? | 父部门 ID | 100 |

**当前校区列表（19 个，parentId=100）：**
| id | 名称 | 类型 |
|----|------|------|
| 100 | 本乐戏剧 | 根节点 |
| 120 | 东莞校区 | 正式 |
| 121 | 南朗校区 | 正式 |
| 115 | 中珠校区 | 正式 |
| 113 | 斗门井岸校区 | 正式 |
| 114 | 斗门珠峰校区 | 正式 |
| 118 | 体育中心校区 | 正式 |
| 119 | 印象城旗舰校区 | 正式 |
| 117 | 湾仔沙校区 | 正式 |
| 116 | 吉大校区 | 正式 |
| 122 | 武汉中南校区 | 正式 |
| 123 | 西安曲江校区 | 正式 |
| 126 | 榆林高新校区 | 正式 |
| 124 | 神木黄庄校区 | 正式 |
| 125 | 神木新村校区 | 正式 |
| 127 | 东莞星河城校区 | 正式 |
| 101 | 测试--珠海斗门校区 | 测试 |
| 102 | 测试--珠海吉大新华校区 | 测试 |
| 112 | 内测--测试校区测试 | 测试 |

---

## 5. 关键枚举值（字典数据）

### 5.1 主渠道（leads_channel）
| value | label |
|-------|-------|
| RF | 1-RF转介绍 |
| CC | 2-CC约访 |
| TMK | 3-TMK约访 |
| PWI | 4-PWI拉访 |
| WI | 5-WI自然到访 |
| EX | 6-EX其他 |
| OL | 7-OL线上 |

### 5.2 细分渠道（detail_channel）— 80 项
编码为数字字符串（"1"-"80"），标签包含活动名称和时间信息。主要分类：
- CC约访系列（异业、步步高电话、第三方数据、网络、老数据、公开课、本乐微剧场等）
- TMK约访系列（异业、步步高电话、第三方数据、网络、转介绍、美团等）
- PWI拉访系列（现访、地推、约访、网络、各校区年度招生风暴等）
- WI自然到访（网络、转介绍、电梯广告）
- EX其他（税务局、公立学校、公司企业、社区、银行、校友会等启蒙之旅活动）
- OL线上（小红书、抖音、美团、视频号、大众点评、微信公众号）

### 5.3 跟进进度（follow_up_progress）
| value | label |
|-------|-------|
| 0 | 待跟进 |
| 1 | 跟进中 |
| 2 | 流失中 |
| 7 | 已失效 |

### 5.4 阶段标签（student_order_level_tag）
| value | label |
|-------|-------|
| 0ZHJD | 未到访阶段 |
| 1ZHJD | 一级转化阶段 |
| 2ZHJD | 二级转化阶段 |
| 3ZHJD | 三级转化阶段 |
| 4ZHJD | 退费阶段 |
| 5ZHJD | 失效阶段 |

### 5.5 与学生关系（mobileRelation 字段值）
| value | label |
|-------|-------|
| dad | 父亲 |
| mom | 母亲 |
| 其他 | （可能还有更多，表单仅显示2项） |

### 5.6 年级（grades 字典，跨多个 dictType）
- **幼儿园（grades_K_tag）**：托管、小班、中班、大班、学前班、学前班or一年级
- **小学（grades_P_tag）**：一年级 ~ 六年级
- **初中（grades_M_tag）**：初一、初二、初三
- **高中（grades_H_tag）**：高一 ~ 高三、毕业后1-5年

### 5.7 性别（system_user_sex）
| value | label |
|-------|-------|
| 1 | 男 |
| 2 | 女 |
| 0 | 未知 |

### 5.8 业绩标签类型（student_achievement_tag）
| value | label |
|-------|-------|
| 1 | 阶段标签 |
| 2 | 2099转化 |
| 3 | 续费标签 |
| 4 | 第三方平台 |
| 5 | 董事长优惠类别 |
| 6 | 报读标签 |

### 5.9 跟进人员类型（leads_follower_type）
| value | label |
|-------|-------|
| 1 | 课程顾问 |
| 2 | 班主任 |
| 3 | 电话销售 |
| 4 | 地推人员 |

---

## 6. 数据关联与业务流转分析

### 6.1 核心关联关系
```
线索(Leads) 1:1 学生(StudentInfo)  — 通过 studentId 关联
线索(Leads) N:1 校区(Dept)        — 通过 campusId 关联
线索(Leads) N:1 课程顾问(User)    — 通过 salesUserId 关联
线索(Leads) N:1 班主任(User)      — 通过 classTeacherId 关联
线索(Leads) N:1 电话销售(User)    — 通过 telemarketingUserId 关联
线索(Leads) N:1 地推人员(User)    — 通过 marketerUserId 关联
线索(Leads) N:1 副销售(User)      — 通过 salesSubUserId 关联
线索(Leads) N:1 前台接待(User)    — 通过 receptionistUserId 关联
学生(StudentInfo) 1:N 标签(Tags)  — 通过 studentId 关联
学生(StudentInfo) N:N 校区(Dept)  — 通过 deptList 关联（多校区）
```

### 6.2 关键业务发现

1. **线索与学生是 1:1 关系**：每创建一条线索，系统会同时创建一个对应的 `StudentInfo` 记录。线索是销售视角，学生是教务视角。

2. **同一手机号可对应多条线索**：观察到同一手机号 `13728168135` 关联了两条不同线索（莫镇宇和莫镇同），说明系统允许一个家长为多个孩子创建线索。共享 `userId` 但有不同的 `studentId`。

3. **校区作为数据隔离维度**：列表查询必须先选择校区（`campusIds`），校区是最核心的数据分区维度。

4. **跟进人员依赖校区**：课程顾问、班主任、电话销售、地推人员的下拉选项取决于所选校区（调用 `/system/dept/list-all-simple/by/user` 后筛选）。

5. **渠道体系是两级结构**：主渠道（7 类）→ 细分渠道（80+ 项），细分渠道与活动时间强绑定（如"PWI-2025.06招生风暴"），说明系统的渠道管理高度运营化。

6. **转介绍机制复杂**：支持三种转介绍来源——学生、员工、其他（自由文本），是重要的营销追踪手段。

7. **学生标签系统**：通过 `student/tag/list/by/student` 接口管理，标签类型包括阶段标签、2099转化、续费标签、第三方平台、董事长优惠类别、报读标签共 6 类。

8. **人脸识别功能**：StudentInfo 中包含 faceDbName、faceEntityId、faceId 等字段，说明系统集成了人脸识别（可能用于到访签到或考勤）。

9. **课时余额追踪**：线索中的 `consumedPeriod`/`consumedOrderPeriod` 和学生中的 `periodRemains`/`tuitionRemains` 构成了一个课时消费追踪体系。

---

## 7. 字典数据系统架构观察

系统使用 `dict-data` 统一管理枚举值，共 **186 种** 字典类型，涵盖：
- 业务状态类（订单状态、支付状态、考勤状态等）
- 分类类（渠道、年级、课程类型等）
- 系统类（登录类型、操作类型、短信状态等）
- 配置类（支付平台、学校列表、住宅小区列表等）

**特殊发现**：
- `kindergarten_list` 有 **358** 项（幼儿园列表）
- `primary_school_list` 有 **460** 项（小学列表）
- `middle_school_list` 有 **79** 项（中学列表）
- `residential_compound_list` 仅有 **2** 项（住宅小区列表，可能大部分小区数据存储在其他位置）

---

## 8. 技术债与潜在问题

1. **字典数据过大**：一次性加载 186 种字典全量数据，响应体很大（数十 KB），影响首页加载性能。
2. **校区选择必填但不友好**：列表默认不显示数据，需要用户手动选择校区后搜索，UX 不佳。
3. **编辑表单字段重复**："董事长优惠类别"出现了两次，可能是 Bug。
4. **mobileRelation 枚举不完整**：表单下拉仅显示"父亲/母亲"两个选项，但实际业务可能需要更多关系类型。
5. **细分渠道与时间强耦合**：渠道名称中嵌入了年份和活动名（如"PWI-2025.06招生风暴"），导致字典数据不断膨胀，管理困难。
6. **软删除但无物理隔离**：使用 `deleted` 字段做软删除，长期积累会影响查询性能。

---

## 9. 截图清单

| 文件名 | 内容 |
|--------|------|
| 01_landing_page.png | 系统登录页 |
| 02_login_form.png | 登录表单 |
| 04_after_login.png | 登录后主页 |
| 06_leads_page.png | 销售线索管理页面 |
| 07_add_lead_form.png | 新增线索弹窗（顶部） |
| 09_add_lead_form_top.png | 新增线索表单顶部 |
| 12_add_lead_bottom.png | 新增线索表单底部（含校验错误） |
| 13_leads_list_after_search.png | 搜索后的线索列表 |
| 16_leads_list.png | 线索列表（含数据） |
| 17_lead_edit.png | 编辑线索弹窗 |
