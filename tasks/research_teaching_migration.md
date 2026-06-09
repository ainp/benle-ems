# 教务层（班级/排课/考勤）可迁移性 — 二次深度调研结论

> 调研日期：2026-06-08　视角：Senior DBA + Backend Architect
> 触发：用户提供旧系统「班级详情」截图，质疑此前「班级排课不可迁」结论，要求重新深挖
> 基准校区：斗门珠峰 dept=114（项目历来 smoke 基准）
> 方法：只读旧库探查（`_explore/07e_*.ts` + `07f_*.ts`，零写入，遵守旧库只读铁律）
> 结论：**此前「不可迁」是误判。教务层关联键齐全，可精确迁移。**

---

## 0. 一句话结论

旧系统教务层（班级/班级学生/班级教师/排课/考勤）的**内部关联键 100% 齐全**，可精确迁入新系统对应模型。
此前「不可迁」的结论建立在一个**被夸大的前提**上——只有「订单桥接键 order_id」缺失，被误读成了「整张班级学生表全空」。

---

## 1. 推翻旧结论：证据对照

### 1.1 旧结论原文（`migration_feasibility_conclusion.md §4`）
> `classes_student` 的 `order_id` / `order_item_id` / `total_period` / `period_remains` **全为 null**（19994 行全空）
> → 班级学生记录**无法回溯到具体订单**，**无法精确迁入**。

### 1.2 实测真相（`07e` 探查，dept=114，classes_student 1569 行）

| 字段 | 填充率 | 旧结论 | 真相 |
|---|---|---|---|
| `classes_id`（班级关联键） | **100.0%** | （未提及） | ✅ 齐全 |
| `student_id`（学生关联键） | **100.0%** | （未提及） | ✅ 齐全 |
| `course_id`（课程关联键） | **100.0%** | （未提及） | ✅ 齐全 |
| `deducted_period`（已耗课时，NOTNULL） | **100%** 非空 / 84.8% >0 | （未提及） | ✅ 截图"已扣课时"来源 |
| `deducted_tuition`（已耗学费，NOTNULL） | **100%** 非空 | （未提及） | ✅ 截图"已扣学费"来源 |
| `order_id` | 0% | "全空" | ⚠️ 确实空（订单桥接键） |
| `order_item_id` | 0% | "全空" | ⚠️ 确实空 |
| `total_period` | 0% | "全空" | ⚠️ 确实空 |
| `period_remains` | 0% | "全空" | ⚠️ 确实空（剩余课时不在此表，在 `student_class_hour`） |

**关键澄清**：旧结论列举的 4 个空字段都是「订单/课时冗余字段」，**全部不是新系统 `ClassStudent` 所需**。
新系统 `ClassStudent` 模型（`schema.prisma:1757`）只需 `classId + studentId + status` —— 这三者旧库 **100% 齐全**。

### 1.3 截图数据来源逐项核对（证明可 1:1 还原）

| 截图字段 | 数据来源 | 迁移状态 |
|---|---|---|
| 班级基本信息（名称/状态/座位/开班结班/人均·满班课时） | `classes_info` | ✅ 字段完整可迁 |
| 学员姓名/手机/校区/年级/学校 | `student_info`/`student_detail` | ✅ 已迁（Phase 3） |
| **已扣课时 / 已扣学费** | `classes_student.deducted_period` / `deducted_tuition` | ✅ NOTNULL 可迁 |
| **本季度剩余课时** | `student_class_hour`（JOIN by student+course） | ✅ 已迁为 `ClassHour`（Phase 6） |
| 课程顾问 | 学生 sales | ✅ 已迁 |

---

## 2. 数据规模（dept=114，deleted=0）

| 旧表 | 行数 | → 新模型 | 关联键命中 |
|---|---|---|---|
| `classes_info`（班级） | **143** | `Class` | course_id→spu **143/143** · category_id→cat **143/143** |
| `classes_student`（班级学生） | **1569** | `ClassStudent` | classes_id/student_id **100%** |
| `classes_teacher`（班级教师） | **158** | `ClassTeacher` | user_id **158/158**（12 个教师） |
| `classes_schedule`（排课） | **3213** | `Schedule` | teacher_id/classroom_id **100%**，日期 2024-07~2026-08 |
| `classes_attendance`（考勤） | **42549** | `Attendance` | schedule_id 命中 **42483/42549（99.8%）** |

> 全租户量级（参考，所有校区合计）：classes_info ~1925 · classes_student ~21198 · classes_schedule ~36479 · classes_attendance ~390805。
> 另有可选增强表：`classes_class_hour_log`（72万，课时账本）· `classes_remedial`（9870 补课）· `classes_homework`+`reply`（9651+73319 作业）· `classes_classes_tag`（8013 标签）。

---

## 3. 字段映射表（旧 → 新）

### 3.1 `classes_info` → `Class`
| 旧字段 | 新字段 | 说明 |
|---|---|---|
| `name` | `name` | 班级全名 |
| `no` | `no`（@unique） | 主课耗号（如 e26052411） |
| `abbr` | （存 name 或 remark） | 简称 |
| `course_id`（→product_spu） | `courseId` | **经 06_products idmap 映射** |
| `category_id`（→product_category） | `categoryId` | **经 06_products idmap 映射** |
| `classroom_id` | `classroomId` | 经 06c_classrooms idmap 映射 |
| `max_student` | `maxStudent` | 满班人数 |
| `default_student_count` | （座位数，新无独立字段→maxStudent或扩展） | 截图"座位数" |
| `avg_targeted_class_hour` | （扩展/totalPeriod 推导） | 人均目标课时 |
| `full_targeted_class_hour` | `totalPeriod` | 满班目标总课时 |
| `deduct` | `deduct` | 单次扣课时 |
| `benefit` | `benefit` | 教师课酬 |
| `season_tag`（如 2024_summer） | `season`+`seasonYear`+`seasonTag` | 解析季节+学年 |
| `stage_tag` | `subCategory` | 期数 |
| `status`（1/2/3/4） | `status`（0/1/2/3） | **需建状态映射表**（见 §3.4） |
| `start_time`/`end_time` | `startTime`/`endTime` | 开/结班时间 |

### 3.2 `classes_student` → `ClassStudent`
| 旧 | 新 |
|---|---|
| `classes_id`（→Class idmap） | `classId` |
| `student_id`（→Student idmap，Phase3） | `studentId` |
| `status`（全=1 在读） | `status`（1=在读） |
> `deducted_period`/`deducted_tuition` 新模型不存（新系统课时统一走 `ClassHour` 余额体系），作审计可弃或留 log。

### 3.3 `classes_teacher`→`ClassTeacher` · `classes_schedule`→`Schedule` · `classes_attendance`→`Attendance`
- **ClassTeacher**：`classes_id`+`user_id`（→User idmap，Phase2）+`type`（主讲/助教）
- **Schedule**：`classes_id`+`schedule_date`+`start_time`+`end_time`+`teacher_id`+`classroom_id`+`deduct`+`assistant_id`+`topic`+`status`（0未开始/1已完成→映射）
- **Attendance**：`schedule_id`+`student_id`+`status`+`absent_type`+`deduct`+`snap_period_remains`+`snap_tuition_remains`（旧表字段与新 `Attendance` 几乎一一对应，含余额快照）

### 3.4 状态枚举映射（待确认）
- `classes_info.status`：旧 1/2/3/4（实测 17/12/13/101）→ 新 0待开课/1开课有座/2开课无座/3已结课。
  推断：旧4=已结课（101 个历史班，占比最高，合理）；旧1/2/3=报名中/有座/满座。**迁移前抽样核对 UI 文案确认**。
- `classes_attendance.status×absent_type`：旧有 0~8 多档（到课/迟到/请假/缺课/补课等）→ 新 1到课/2迟到/3请假/4缺课。需建明细映射表。

---

## 4. 新系统取数闭环验证（迁入后能否正常展示）

`class.service.ts:getClassStudents`（班级详情学员列表）取数路径：
```
ClassStudent(status=1) ──► 学员名单（迁移填充）
        └─ ClassHour.groupBy(studentId, courseId=班级.courseId) ──► 总课时/剩余课时（已迁）
```
- 学员名单来自 `ClassStudent`（本次迁移填充）✅
- 总课时/剩余课时来自 **已迁的 `ClassHour`**（06m，1945 行）按 `studentId+courseId` 聚合 ✅
- 两边 `courseId` **同源**（都从 `product_spu` 经 06_products 映射）→ 聚合必然命中 ✅

**结论**：迁入 `Class`+`ClassStudent` 后，班级详情页学员列表与「剩余课时」**自动正确展示**，无需额外开发。

---

## 5. 唯一的真实损失（必须诚实说明）

`classes_student.order_id`/`order_item_id` 为空 → 新系统 `OrderItemPeriod.classId`（订单期↔班级的财务关联）**无法直接回填**。

**影响面（精确界定）**：
- ❌ **不影响** 班级详情页（学员/课时正常，§4 已证）
- ❌ **不影响** 课时余额（已由 `ClassHour` 迁好）
- ❌ **不影响** 已结课班级（status=4，101/143 = 71%；课已上完、余额已正确，本就不需要此关联）
- ⚠️ **仅影响** 在读班级（status=1/2/3，约 42/143）在新系统**继续扣课时/选班展示**：
  - 订单详情页的「已选班级」标记显示不出来
  - 新系统再点「选班」时不知道已选过，可能重复

**两种弥补手段**：
1. **反向回填（增强项，可自动）**：用 `student_id + course_id(→courseId) + season` 把「班级学生」匹配到「订单期 OrderItemPeriod」，回填 `classId`。因有 course+season 双锚点，准确率远高于旧 plan 预想的「纯模糊重建」。少数一对多歧义可人工裁决。
2. **新系统重新选班（人工）**：仅对在读班级，由校管在新系统点一次「选班」重建关联。量小（~42 班）。

---

## 6. 迁移方案选项与权衡

| 方案 | 范围 | 工程量 | 风险 | 维护 | 评价 |
|---|---|---|---|---|---|
| **A. 全量精迁（推荐）** | 班级+学生+教师+排课+考勤全迁，OrderItemPeriod.classId 用 §5.1 反向回填 | 中（1 个新阶段 `08_teaching.ts`，复用 ETL 框架）| 低（关联键齐全，多重门禁兜底） | 低 | 历史教务 1:1 还原，截图完全复现 |
| **B. 仅迁班级骨架** | 只迁 `Class`+`ClassStudent`+`ClassTeacher`，不迁排课/考勤 | 小 | 低 | 低 | 班级名单在，但无历史排课/考勤明细 |
| **C. 仅在读班级** | 只迁 status=1/2/3 的在读班（~42 班）+ 其排课/考勤，历史结课班不迁 | 小 | 低 | 中 | 抓住"当前在读"，弃历史；但历史查询要切旧系统 |
| **D. 不迁（旧结论）** | 校管新系统重建 | 0 | — | 高（人工重建 143 班） | 已被证明非必要 |

### 推荐：方案 A（全量精迁）
**理由**：
1. 关联键 100% 齐全，迁移本质是「带 idmap 的结构搬运」，正是已成熟的 ETL 框架最擅长的，**非高风险模糊重建**。
2. 复用全部既有资产（`lib/etl.ts` idmap/dry-run/RLS门禁/pg_dump + 06_products/03_students/02_users/06c idmap），增量成本主要是 1 个 `08_teaching.ts` 阶段。
3. 考勤 42549 行虽多，但纯结构映射、批量插入，无业务计算。
4. 历史教务数据（谁在哪个班、上过哪些课、考勤明细）对教师/家长有长期查询价值，1:1 还原后新系统即可独立运行、无需回切旧系统。

---

## 7. 方案 A 落地路线（待批准后执行，本次不写代码）

新增阶段（接在 06m_class_hours 之后）：
- `08a_classes.ts`：`classes_info` → `Class`（course/category/classroom idmap 映射 + 状态映射 + season 解析）
- `08b_class_students.ts`：`classes_student` → `ClassStudent`（class/student idmap）
- `08c_class_teachers.ts`：`classes_teacher` → `ClassTeacher`（class/user idmap）
- `08d_schedules.ts`：`classes_schedule` → `Schedule`（class/teacher/classroom idmap + 状态映射）
- `08e_attendances.ts`：`classes_attendance` → `Attendance`（schedule/student idmap + 状态映射 + 余额快照）
- `08f_backfill_orderitem_classid.ts`（增强）：student+course+season 反向回填 `OrderItemPeriod.classId`

每阶段配套：`--dept=N` 参数化 + idmap 三层幂等 + RLS 可见性门禁（Class/Schedule/Attendance 受 RLS，需 organizationId）+ 退化基线门禁 + `verify-migrate-phase8-*.mjs`。
全部 dev dry-run→apply 验证后再 prod。

### 待用户拍板的决策点
1. **方案选择**：A（全量精迁）/ B（仅骨架）/ C（仅在读班）/ D（不迁）
2. **回填 OrderItemPeriod.classId**：要做（增强）还是不做（在读班新系统重选）
3. **迁移范围**：先 dept=114 验证一遍，还是直接对已迁的全部 6 租户/15 校区铺开
4. **状态映射**：classes_info.status 与 attendance.status 的旧→新映射需用户确认 UI 语义

---

## 8. 探查脚本（本次新增，只读，留作证据）
- `scripts/migrate-legacy/_explore/07e_explore_teaching_migratability.ts` — 五表结构+填充率+样本
- `scripts/migrate-legacy/_explore/07f_explore_teaching_mapping.ts` — course_id 指向/关联率/状态枚举
