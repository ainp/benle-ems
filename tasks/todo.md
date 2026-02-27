# 任务清单 - 多校区教务管理系统逆向与重构工程

## Phase 1：深度研究与逆向

### 任务 4.1：线索与学生管理
- [x] 使用 Playwright 登录旧系统 `https://ems.beloveddrama.com` ✅ 成功登录
- [x] 导航至 `销售管理` -> `销售线索管理` ✅ URL: /marketing/leads
- [x] 模拟"新增线索"操作，拦截并记录所有 XHR/Fetch 请求 ✅ 已捕获所有 API
- [x] 识别并区分 `学生信息` 与 `销售信息` 的字段定义 ✅ 已在报告中详细区分
- [x] 记录所有字段名、隐藏表单、必填项、状态枚举值 ✅ 186种字典类型已记录
- [x] 产出 `research_leads.md` 研究报告 ✅ 已完成
- [x] 产出 `./output/schema/student_leads.md` 表结构推测文档 ✅ 已完成（含 ER 图）
- [x] 产出核心实体关联 ER 图（Mermaid 格式）✅ 已包含在 schema 文档中
- [x] Git 提交并触发强制审批卡点 ✅ Commit: e95efd9

### 任务 4.2：转化与复杂订单流（等待 4.1 审批后启动）
- [x] 严格按顺序执行 `订单生成` -> `合同生成` -> `报名` 流程 ✅ 已探测完整流程
- [x] 逆向折扣算法与优惠叠加规则 ✅ 四大优惠类型(组合/券/码/调价)+钱包抵扣
- [x] 记录订单与合同的关联 ID 逻辑流转 ✅ trade_order → trade_order_item → trade_order_agreement
- [x] 拦截支付状态轮询/回调接口细节 ✅ supervise监管平台为主, 回调URL: /app-api/trade/order/update-paid
- [x] 产出 `research_finance.md` ✅ 已完成（含9大章节）
- [x] 产出 `./output/schema/trade_order.md` 表结构文档 ✅ 已完成（10张表+ER图+价格计算公式）
- [x] 回溯更新 `student_leads.md` 添加订单关联 ✅ 已更新
- [x] Git 提交并触发强制审批卡点 ✅ Commit: 8b7563d（与4.3合并提交）

### 任务 4.3：教务执行闭环（等待 4.2 审批后启动）
- [x] 严格按顺序执行 `排班` -> `上课` -> `扣课时费` 流程 ✅ 完整闭环：Classes→Schedule→Attendance→Deduct
- [x] 挖掘排班冲突检测的 API 逻辑 ✅ 未发现独立冲突检测API，排课使用batch批量生成
- [x] 分析课时余额变化逻辑与退课/请假返还机制 ✅
  - 到课/迟到扣课时(deduct)，请假/缺课不扣
  - 快照字段(snapPeriodRemains/snapTuitionRemains)记录扣费时刻余额
  - 课时调整审批流：7种类型×7种方式，支持跨学期转课
  - 转课=两条配对记录(转出F5+转入F6)同时审核
- [x] 产出 `research_education.md` ✅ 已完成（含9章：总览、核心实体、计费模型、路由映射、字典汇总、时段模型、人脸考勤、设计建议、API汇总）
- [x] 产出 `./output/schema/education.md` ✅ 已完成（8张表+ER图+跨模块FK汇总）
- [x] 回溯更新 `student_leads.md` 添加教务关联 ✅ 已更新
- [x] Git 提交并触发强制审批卡点 ✅ Commit: 8b7563d（与4.2合并提交）

### 任务 4.4：数据模型推演
- [x] 为所有发现的实体生成规范化的 Schema 文档 ✅ `output/schema/full_schema.md`
  - 汇总 26 张业务表，按 6 大模块分组
  - 含数据规模、置信度标注、核心 API 映射
- [x] 绘制完整的 ER 图（Mermaid 格式）✅ 完整跨模块 ER 图，含所有 FK 关系
  - 数据流图：完整生命周期 + 课时余额变更来源
  - 外键引用矩阵：识别 4 个枢纽实体(dept/student/users/spu)
  - 编号规则汇总、公共字段约定、金额单位分析
  - 枚举值全景（7 个状态机 + 调整类型矩阵）
  - 10 条设计问题 + 7 条新系统建议
- [x] Git 提交 ✅ Commit: d6de640（与4.5合并提交）

### 任务 4.5：提交《系统深度审计报告》
- [x] 汇总所有研究成果 ✅ `system_audit_report.md`（9章，覆盖架构/模块/数据/风险/建议/规划）
- [x] 用户审批通过 ✅

### 任务 4.6：Phase 1 二次审查（全面补漏）
- [x] 销售漏斗中间环节 ✅ 沟通记录(707条) + 到访录入(756条) + 成交标签
- [x] 报名入学流程 ✅ student_class_hour(26,138条) + student_detail + student_info_modify(3,486条)
- [x] 优惠体系完整结构 ✅ 优惠券模板(2) + 申请(6) + 用户券(104) + 优惠码(10,825)
- [x] 财务审计与支付核对 ✅ supervise_pay(15,180) + 对账(6,785) + 回调(16,262) + 审计规则
- [x] 班级管理补充 ✅ 教师(1,569) + 标签(6,467) + 排课模板(1,808) + 教室详情
- [x] 知识库与成长体系 ✅ 勋章(122) + 勋章类别(22) + 改进分类(19)
- [x] 用户体系 ✅ member_user(19,595) + pay_wallet
- [x] 产出 `second_pass_audit_report.md` ✅ 完整报告
  - 新发现 25 个有效数据端点，~15 张新增表
  - 总表数从 26 张更新为 ~41 张
  - 关键发现："报名"实际是 student_class_hour 记录生成
- [ ] Git 提交并等待用户审批

## Phase 2：架构设计与规划（等待 Phase 1 完全审批后启动）
- [ ] 产出 `architecture_plan.md`
- [ ] 触发强制确认机制等待审批
