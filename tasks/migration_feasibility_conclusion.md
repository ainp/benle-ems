# 校区数据迁移可行性调研 — 结论报告

> ⚠️ **本文「班级/排课/考勤无法迁移」的结论已于 Phase 8（2026-06）被推翻并实际投产。**
> 下文 §1 第 23 行、§3、§4、§总览仍是 2026-05-30 当时判断，保留作历史。**真相**：旧库班级关联键
> （classes_id/student_id/course_id）100% 齐全，新 `ClassStudent` **根本不需要订单桥接键**（当时误把
> 「订单↔班级无桥接」当成阻断，实际班级学生关联自洽）。已新增 08a-08f 六阶段，**全 15 校区班级/排课/考勤
> prod 上线**（合计班级 1730+143 / 考勤 337899+39416）。详见 `research_teaching_migration.md`（推翻证据链）
> + `plan_p8_teaching.md`（施工蓝图）。
>
> 调研对象：斗门珠峰校区（旧系统 dept_id=114）单校区全链迁移
> 旧系统：芋道/yudao（MySQL，Vue3+ElementPlus）→ 新系统：Next.js 15 + Prisma 6 + PostgreSQL 16
> 目的：**验证数据迁移可行性**（非正式投产），为多校区推进决策提供依据
> 结论日期：2026-05-30（教务层结论已被 2026-06 Phase 8 推翻）

## 1. 迁移成果总览（prod 实况）

| 域 | 表 | 数量 | 评价 |
|---|---|---|---|
| 组织/校区 | organizations / campuses | 1 / 1 | ✅ |
| 用户 | users | 25 | ✅ |
| 学生 | students | 1081 | ✅ |
| 线索 | leads | 1081 | ✅ |
| 订单 | orders / order_items / order_item_periods | 1901 / 2429 / 2428 | ✅ |
| 支付 | payments | 1901 | ✅ |
| 定金（钱包余额） | deposits | 21 | ✅ |
| 合同 | agreements | 1646 | ✅ |
| 产品 | courses / course_skus | 36 / 360 | ✅（经重新设计，见 §3） |
| 教室 | classrooms | 8 | ✅ |
| **课时账户** | class_hours | **1945**（2026-05-30 补迁，余额 28200 课时/338 学生） | ✅ 关联键齐全可精确迁 |
| **班级/排课/考勤** | classes / schedules / attendances | ~~0/0/0~~ → **Phase 8 已全迁** | ✅ **见顶部横幅 / plan_p8_teaching.md** |
| 退款 | refunds | 0 | — 无历史退款，正常 |

订单状态：待支付 254 + 已支付 1647。

## 2. 分层结论

### ✅ 可接受（迁移效果达标）
组织、校区、用户、学生、线索、订单、支付、定金、合同、产品（重设计后）、教室。
- 全程 **dry-run→apply 双门 + RLS 可见性门禁 + 金额不变量门禁 + prod pg_dump 兜底**
- 核心不变量恒成立：`period.tuition + textbookPaid == item.payPrice`
- 脏/测试单（pay_price=1分挂¥100教材）用**钳制**而非丢弃，**不丢单**且不变量守恒

### ✅ 课时账户（补迁完成，2026-05-30）
真值源 `student_class_hour`（**关联键齐全**：student_id/order_id/order_item_id/dept_id/period_remains）。
珠峰 1945 行精确迁入 ClassHour，order_item_id 78.5% 命中已迁订单项（courseId 继承），
对账门禁：剩余课时合计 28200 与旧库一致。**学生课时余额恢复正常。**
> ⚠️ 注意区分：`student_class_hour`（课时账户，关联键全）≠ `classes_student`（班级学生，关联键空）。
> 废稿 07_class_hours.ts 用 `findFirst({})` 无映射 + 字段错(courseName)，从未跑通；已由 06m 正确实现替代。

### ❌ 真难点：班级/排课/考勤（仍未迁）
旧库有海量数据（classes_info 1915 班 / classes_student 2.2万 / classes_schedule 3.9万 / attendances 41万），
但 `classes_student.order_id/order_item_id/total_period` **全为 null**——班级↔订单无桥接键，**无法精确迁入**。

## 3. 关键发现一：产品规格不能直迁

旧 `product_spu` = 「逻辑课程 × 年 × 季 × 课时档」**笛卡尔展开**（84 spu→342 SKU，含大量历史年季/体验课噪音，每 SKU 强制单期、教材费 0），**不符合新系统「季节班+全年班多期组合」设计**。

**解法（已落地，路线 X）**：
- 迁入 342 SKU 全归档（status=0）、30 门零订单旧课软删、4 门有订单旧课下架
- 用户按新系统设计**手工新建目标规格**（rolling 4 + multi-seasonal 14），覆盖全部旧成交形态
- 历史订单靠**下单快照**（courseName/price/period 等冗余字段）保持显示/金额不变，**零损伤**
- 60节语义经旧库排课证据判定 ≈「两季各30」，被新「60课时(春/秋+暑/寒)」覆盖

**经验**：产品目录是「业务建模」不是「数据搬运」。旧脏数据归档保留护历史，新目录手工建最干净。

## 4. 关键发现二：班级排课为何是难点（根因）

旧系统**订单 ↔ 班级 ↔ 课时之间缺乏外键关联**：
- `classes_student` 的 `order_id` / `order_item_id` / `total_period` / `period_remains` **全为 null**（19994 行全空）
- 即班级学生记录**无法回溯到具体订单/订单项**，课时账户（买了多少/剩多少）也未在该表落库
- 新系统班级模型（Class + ClassStudent + Schedule + ClassHour）依赖订单期（OrderItemPeriod）精确关联，而历史订单是**单期**、与旧班级**无桥接键**

**后果**：无法把"学生在某订单下买的课时"精确映射到"在哪个班、上了多少、剩多少"。强行按 student_id + course + 时间模糊关联，准确率低、风险高。

## 5. 可行性结论

**数据迁移整体可行。** 90% 的业务域（组织/人/订单/钱/产品/合同）迁移效果达标，方法论已成熟（ETL 框架 + 多重门禁 + 可逆兜底）。**唯一硬难点是班级排课/课时**，根因是旧系统自身的关联键缺失，非新系统或迁移方法的问题。

## 6. 后续推进建议（含根据）

### 建议一：多校区扩展 — 可推进
**根据**：单校区全链已验证，ETL 框架（idmap 跨阶段引用 / dry-run / RLS 门禁 / pg_dump）**可直接复用**，换 dept_id + 校区 priceTier 即可。
- 各校区按 §3 模式：迁数据 + 归档旧产品 + 建本校在售目录
- 注意各校区价格档位（priceTier）、加盟/直营（franchise）差异

### 建议二：班级排课 — 三条路径，推荐"期初余额法"
| 路径 | 做法 | 评价 |
|---|---|---|
| **A 期初余额法（推荐）** | 不迁历史排课/考勤，只迁**学生当前课时余额**（旧 classes_student.period_remains 或 student_class_hour）作为新系统期初，**新系统从此重新排课** | 务实、低风险、抓住关键（剩多少课）；历史排课是过程数据，价值随时间衰减 |
| B 模糊重建 | student_id+course+时间 推断班级归属 | 高成本、低准确，不推荐 |
| C 旧系统只读归档 | 历史排课留旧库查询，新系统从零 | 最省事，但查历史要切系统 |

**根据**：班级排课的业务价值核心是"学生还剩多少课时、在读哪些班"，而非历史每节课记录。期初余额法用最小代价保住核心，规避无解的关联难题。
> ✅ **已落地（2026-05-30，06m_class_hours）**：`student_class_hour` 关联键齐全，**比预想更好——可精确迁**（非模糊余额）：1945 账户、余额 28200、order_item_id 78.5% 命中订单项、courseId 继承、对账门禁通过。课时余额已恢复。
> 剩"在读哪些班"（班级排课）——按 §4 仍是难点，多校区投产时用"新系统重新建班排课"绕过。

### 建议三：dev/prod 环境一致性 — 建机制
**根据**：本次 dev（开发累积库，415 可下单 SKU）与 prod（重置后干净库，18 SKU）已深度分叉。多校区推进前应确立：
- 推荐 prod→dev 全库镜像脚本（`sync-dev-from-prod`），开发测试在 prod 镜像上做
- 或确立"dev 先配→测→单向同步 prod"工作流，避免直接动 prod

### 建议四：正式投产前置清单（已部分就绪）
- ✅ 产品在售目录（rolling/multi-seasonal）
- ✅ 优惠政策（招新 valueB / 续费 4 条 + 8 SKU 绑定 / isAnnualPlan 全年包）
- ✅ 课时期初余额迁入（06m，余额已恢复）
- ⬜ 班级排课：新系统重新建班排课（旧排课无法精确迁，见 §4）
- ⬜ dev/prod 一致性机制

## 7. 沉淀的方法论资产
- ETL 框架：`scripts/migrate-legacy/lib/etl.ts`（idmap / dry-run / RLS 门禁 / pg_dump）
- 探查脚本范式：`0X_explore_*` 只读探查先行，摸清旧库再迁
- 钳制不丢单 + 金额不变量门禁
- 产品路线 X：归档旧 + 快照护历史 + 手工建新目录
- 详见 `tasks/plan_data_migration.md` / `tasks/sop_campus_migration.md` / `tasks/plan_product_remigration.md`
