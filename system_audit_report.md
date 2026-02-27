# 系统深度审计报告

> **项目**：本乐戏剧教育 EMS（教务管理系统）逆向与重构工程
> **阶段**：Phase 1 深度研究与逆向
> **产出时间**：2026-02-27
> **审计方法**：Playwright 自动化探测 + API 拦截 + 字典数据分析

---

## 一、审计范围与方法

### 1.1 审计目标

对现有 EMS 系统进行全面逆向分析，覆盖从营销获客到教务执行的完整业务闭环，产出可指导新系统重构的数据模型和业务逻辑文档。

### 1.2 审计方法

| 方法 | 工具 | 产出 |
|------|------|------|
| 自动化 UI 探测 | Playwright (headless Chromium) | 15 个探测脚本，56 张页面截图 |
| API 拦截分析 | page.on('response') 网络拦截 | 45 个 JSON 数据样本文件 |
| 字典数据提取 | dict-data/list-all-simple API | 186 种字典类型，完整枚举值 |
| 权限路由发现 | get-permission-info API | 200+ 菜单项，完整路由映射 |

### 1.3 覆盖模块

| 模块 | 任务 | 状态 |
|------|------|------|
| 线索与学生管理 | 4.1 | ✅ 完成 |
| 转化与复杂订单流 | 4.2 | ✅ 完成 |
| 教务执行闭环 | 4.3 | ✅ 完成 |
| 数据模型推演 | 4.4 | ✅ 完成 |

---

## 二、旧系统架构概述

### 2.1 技术栈

| 层级 | 技术 | 说明 |
|------|------|------|
| 前端 | Vue 3 + Element Plus | 基于芋道源码(yudao-cloud)二次开发 |
| 后端 | Java (Spring Boot) | 推测为芋道框架，RESTful API |
| 数据库 | MySQL（推测） | 多租户(tenant_id=1)，逻辑删除 |
| API 网关 | Nginx/Cloudflare | `api.beloveddrama.com/admin-api/` |
| 静态资源 | Cloudflare | `statics.beloveddrama.com` |
| 前端部署 | SPA | `ems.beloveddrama.com` |
| 人脸识别 | 第三方服务 | 人脸库 `Beloved_main_1` |
| 支付 | 第三方监管平台(supervise) | 教育行业资金监管 |

### 2.2 系统规模

| 指标 | 数值 |
|------|------|
| 菜单项总数 | 200+ |
| 字典类型 | 186 种 |
| 校区数量 | 8+ |
| 订单总量 | 19,273 |
| 排课总量 | 2,130 |
| 课时调整记录 | 16,131 |
| 作业记录 | 941 |
| 合同记录 | 615 |
| 已发现业务表 | 26 张 |

### 2.3 核心业务流

```
获客(Leads) → 跟进(FollowUp) → 到访(Visit) → 下单(Order) → 支付(Pay)
    → 成交办理(Achievement) → 合同(Agreement) → 课时充值(ClassHour)
    → 开班(Classes) → 排课(Schedule) → 上课考勤(Attendance) → 扣课时费
    → 请假/补课(Remedial) → 作业(Homework)
    → 课时调整(Adjust: 转课/退课/增减)
```

---

## 三、各模块逆向分析总结

### 3.1 营销与学生管理

**核心发现**：
- 线索(leads)与学生(student_info)是 1:1 绑定关系，创建线索自动创建学生记录
- 渠道体系为两级结构：7 种主渠道(RF/CC/TMK/PWI/WI/EX/OL) → 80+ 细分渠道
- 一条线索可分配 6 种跟进角色（课程顾问、班主任、电话销售、地推、副销售、前台接待）
- 学生信息包含完整的人脸识别数据（faceDbName, faceEntityId, faceId, personFaceId）

**数据表**：marketing_leads, student_info, student_tag, leads_referral

**详细报告**：`research_leads.md` (467行) | **Schema**：`output/schema/student_leads.md`

### 3.2 转化与复杂订单流

**核心发现**：
- 订单系统基于芋道商城(yudao-mall)二次开发，保留 SPU/SKU 商品模型
- "课程"被建模为"商品(Product)"：SPU(课程) + SKU(课时规格)
- 四层优惠叠加机制：组合优惠 → 优惠券 → 优惠码 → 调价申请(特批) + 钱包抵扣
- 支付核心是第三方监管平台(supervise)——教育行业资金监管要求
- 每个校区对应不同法人主体的支付应用（18 个 pay_campus_app）
- 合同数据存储在单个 JSON 字段(formData)中，包含完整的学生/家长/课程/价格/电子签名信息
- 成交办理(achievement)有 6 种状态，控制收入确认模式

**数据表**：trade_order, trade_order_item, product_spu, product_sku, product_category, pay_order, pay_campus_app, trade_order_agreement, trade_order_discount_log, promotion_course_combination

**详细报告**：`research_finance.md` (687行) | **Schema**：`output/schema/trade_order.md`

### 3.3 教务执行闭环

**核心发现**：
- 班级(classes_info)是教务核心实体，命名包含 8 维信息（校区+学期+课程+教师+代号+级别+细分+教室）
- 排课采用批次模式，编号层级为 `班级编号-序号`
- 考勤有三种记录方式：人脸识别(1)、手动(2)、自动(3)
- 课时扣费在考勤点名时触发：到课/迟到扣课时，请假/缺课不扣
- deduct/benefit 赠课机制：购买 N 课时，每节扣 deduct 课时赠 benefit 课时
- 补课系统有 7 种状态，流程碎片化
- 课时调整是独立审批流：7 种调整类型 × 7 种调整方式
- 跨学期转课=成对记录（转出 F5 + 转入 F6），同时提交同时审核

**数据表**：classes_info, classroom_info, classes_schedule, classes_attendance, classes_remedial, student_class_hour, student_class_hour_adjust, classes_homework

**详细报告**：`research_education.md` (631行) | **Schema**：`output/schema/education.md`

---

## 四、数据模型全景

### 4.1 实体统计

| 模块 | 表数量 | 核心表 |
|------|--------|--------|
| 系统基础 | 3 | system_dept, system_users, system_dict_data |
| 营销与学生 | 4 | marketing_leads, student_info, student_tag, leads_referral |
| 商品与课程 | 3 | product_spu, product_sku, product_category |
| 交易与支付 | 7 | trade_order, trade_order_item, pay_order, trade_order_agreement 等 |
| 教务执行 | 5 | classes_info, classes_schedule, classes_attendance 等 |
| 学生课时 | 2 | student_class_hour, student_class_hour_adjust |
| 促销优惠 | 1 | promotion_course_combination |
| 支付配置 | 1 | pay_campus_app |
| **合计** | **26** | |

### 4.2 枢纽实体（被引用最多）

| 实体 | 被引用次数 | 角色 |
|------|-----------|------|
| system_dept | 8 | 全局数据隔离维度 |
| system_users | 10+ | 多角色（销售/教师/审核人） |
| student_info | 8 | 从营销到教务的主线 |
| product_spu | 4 | 商品模型与教务模型的桥梁 |

### 4.3 完整 ER 图

详见 `output/schema/full_schema.md` 第 2 章，包含所有 26 张表的跨模块关系图。

---

## 五、技术债与风险清单

### 5.1 高风险项（P0 - 必须在新系统中解决）

| # | 风险项 | 影响范围 | 严重程度 | 说明 |
|---|--------|---------|---------|------|
| 1 | **金额单位不一致** | 交易+教务 | 🔴 严重 | 交易模块用"分"(INT)，教务/课时模块用"元"(DECIMAL)，discount_log 也用"元"(INT)。计算错误风险极高 |
| 2 | **合同数据无结构化存储** | 合同模块 | 🔴 严重 | formData 单字段存储全部合同信息（含电子签名），无法查询/索引/校验 |
| 3 | **课时余额无独立变更日志** | 课时模块 | 🔴 严重 | 余额变化依赖考勤快照和调整记录拼接，无法快速审计 |
| 4 | **adjustPrice 符号不一致** | 订单 | 🟡 中等 | 订单表负数=减价，订单项表正数=优惠额度，开发者易混淆 |

### 5.2 中风险项（P1 - 应在新系统中改进）

| # | 风险项 | 影响范围 | 说明 |
|---|--------|---------|------|
| 5 | **时间字段三种格式并存** | 全局 | BIGINT(ms) / [Y,M,D]数组 / DATETIME 混用 |
| 6 | **班级命名嵌入元信息** | 教务 | 8维信息拼接为一个字段，无法结构化查询 |
| 7 | **课时调整复杂度过高** | 课时 | 7×7矩阵=49种组合，维护和理解成本极高 |
| 8 | **补课状态语义重叠** | 教务 | 7种补课状态，部分难以区分（如"待补课"vs"补课待上课"） |
| 9 | **creator 类型不匹配** | 全局 | creator/updater 是 VARCHAR(64)，但 system_users.id 是 BIGINT |
| 10 | **细分渠道无限膨胀** | 营销 | 渠道名称嵌入年份和活动名，每年持续增长 |

### 5.3 低风险项（P2 - 可在后续迭代中处理）

| # | 风险项 | 说明 |
|---|--------|------|
| 11 | 商城遗留字段（delivery_price, pick_up_*, brokerage_*） | 教育场景不使用 |
| 12 | 人脸数据直接存储在 student_info 表 | 应独立为关联表 |
| 13 | 作业的 student_list 用逗号分隔字符串 | 应使用关联表 |
| 14 | 编辑表单"董事长优惠类别"字段重复出现 | 前端 Bug |
| 15 | 列表页默认不加载数据，需手动点击搜索 | UX 问题 |

---

## 六、新系统重构建议

### 6.1 架构选型确认

基于 CLAUDE.md 中已确定的技术栈约束：

| 层级 | 技术选型 | 理由 |
|------|---------|------|
| 数据库 | Prisma + PostgreSQL (Docker) | 类型安全 ORM，强 schema 管理 |
| 后端 | Next.js API Routes 或独立 Node 服务 | 全栈 TypeScript |
| 前端 | Next.js + shadcn/ui + Tailwind | 组件一致性 |
| 表单 | React Hook Form + Zod | 验证可靠性 |
| 认证 | Logto (self-hosted) → 微信登录 | 免造轮子 |
| 支付 | 微信支付/支付宝官方 SDK | 合规要求 |
| 搜索 | Meilisearch (self-hosted) | 中文分词支持 |
| 文件 | Cloudflare R2 | 全球分发，无出口费 |
| 部署 | Docker Compose + VPS | 单机起步 |
| 监控 | Sentry + Umami | 错误追踪 + 用户分析 |

### 6.2 数据模型重构优先级

#### 第一优先级：核心数据模型

1. **统一金额为分（INT）**：所有模块金额字段统一使用整数（分），展示时除100
2. **统一时间为 ISO 8601**：全部使用标准时间格式
3. **引入课时变更日志表**：
   ```
   class_hour_log(id, student_id, type, delta, balance_after, ref_type, ref_id, created_at)
   type: purchase | attendance | adjust | correction
   ```
4. **结构化班级信息**：拆分为 `dept_id + season_tag + course_level + teacher_id + classroom_id + display_name`

#### 第二优先级：流程简化

5. **简化课时调整为 4 种操作**：增加(add)、减少(deduct)、转出(transfer_out)、转入(transfer_in)
6. **简化补课为 3 步流程**：待补课 → 已安排 → 已完成/取消
7. **合同结构化存储**：拆分 formData 为独立字段 + 签名文件关联

#### 第三优先级：优化改进

8. **渠道管理独立成表**：避免字典数据膨胀
9. **人脸数据独立存储**：`student_face(student_id, provider, external_id, verify_image, is_active)`
10. **作业-学生关联表**：替代逗号分隔字符串
11. **清理商城遗留字段**：移除 delivery/pickup/brokerage 等

### 6.3 数据迁移注意事项

| 风险点 | 迁移策略 |
|--------|---------|
| 金额单位转换 | 教务模块的"元"需 ×100 转为"分"，需处理精度问题 |
| 时间格式统一 | [Y,M,D] 数组需转为 ISO 日期，BIGINT(ms) 需转为 timestamp |
| 合同 formData 拆分 | 需解析 JSON 并映射到新表结构 |
| 班级命名解析 | 需从全名中提取结构化信息 |
| 课时余额核对 | 需通过考勤记录+调整记录重算，与快照对账 |
| 编号体系兼容 | 旧编号需保留为 legacy_no 字段，新系统使用新编号 |

---

## 七、Phase 2 规划建议

### 7.1 建议的 Phase 2 任务拆分

| 任务 | 内容 | 预估复杂度 |
|------|------|-----------|
| 2.1 | Prisma Schema 设计（基于本审计报告） | 中 |
| 2.2 | 数据迁移脚本开发 | 高 |
| 2.3 | 认证系统搭建（Logto） | 低 |
| 2.4 | 核心 CRUD API 开发（线索/学生/订单） | 中 |
| 2.5 | 教务模块 API 开发（班级/排课/考勤） | 高 |
| 2.6 | 前端页面开发 | 高 |
| 2.7 | 支付集成 | 中 |
| 2.8 | 部署与监控 | 低 |

### 7.2 建议的开发顺序

```
Phase 2.1: 基础设施
  → Prisma Schema + 数据库 + Logto 认证 + 项目脚手架

Phase 2.2: 核心数据流（可演示的最小闭环）
  → 线索管理 → 订单创建 → 课时充值 → 班级/排课 → 考勤扣费

Phase 2.3: 完善业务
  → 支付集成 → 合同生成 → 课时调整 → 补课流程 → 作业管理

Phase 2.4: 高级功能
  → 人脸考勤 → 数据报表 → 权限管理 → 数据迁移
```

---

## 八、产出物清单

### 8.1 研究报告（3 份，共 1,785 行）

| 文件 | 行数 | 覆盖范围 |
|------|------|---------|
| `research_leads.md` | 467 | 线索与学生管理模块 |
| `research_finance.md` | 687 | 转化与复杂订单流 |
| `research_education.md` | 631 | 教务执行闭环 |

### 8.2 Schema 文档（4 份，共 1,772 行）

| 文件 | 行数 | 包含表数 |
|------|------|---------|
| `output/schema/student_leads.md` | 273 | 6 张表 |
| `output/schema/trade_order.md` | 499 | 10 张表 |
| `output/schema/education.md` | 423 | 8 张表 |
| `output/schema/full_schema.md` | 577 | 26 张表（全局整合） |

### 8.3 数据样本与截图

| 类型 | 数量 | 路径 |
|------|------|------|
| API 数据样本 | 45 个 JSON 文件 | `output/network_logs/` |
| 页面截图 | 56 张 PNG | `output/screenshots/` |
| 探测脚本 | 15 个 JS 文件（5,604 行） | `scripts/` |

### 8.4 项目管理

| 文件 | 说明 |
|------|------|
| `tasks/todo.md` | 任务清单与进度跟踪 |
| `tasks/lessons.md` | 经验教训沉淀（17 条） |

---

## 九、审批请求

Phase 1 深度研究与逆向工作已全部完成。请审批以下内容：

1. ✅ 26 张业务表的数据模型是否覆盖了核心业务需求？
2. ✅ 技术债与风险清单的优先级排序是否合理？
3. ✅ 新系统重构建议是否符合预期方向？
4. ✅ Phase 2 任务拆分是否合理？

**请确认是否可以进入 Phase 2：架构设计与规划。**
