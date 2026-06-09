# Phase 8 教务层迁移 — 施工蓝图（班级/排课/考勤）

> 创建：2026-06-08　视角：Senior DBA + Backend Architect
> 前置：`tasks/research_teaching_migration.md`（可迁性证据链）
> 用户已批准：**方案 A 全量精迁 + OrderItemPeriod.classId 反向回填 + 先 dept=114 验证**
> 节奏：dev 全链 dry-run→apply→verify 跑通 → 汇报 → 用户批准后才 prod（prod 不可逆，必停）

---

## 1. 阶段拆分（接在 06m_class_hours 之后）

| 阶段 | 脚本 | 旧表→新模型 | 依赖 idmap | RLS |
|---|---|---|---|---|
| 08a | `08a_classes.ts` | `classes_info` → `Class` | 01(dept/org)·06_products(spu→course/category)·06c(classroom) | ✅ classes 受 RLS |
| 08b | `08b_class_students.ts` | `classes_student` → `ClassStudent` | 08a(class)·03(student) | ⚠️ 经 classId 间接隔离 |
| 08c | `08c_class_teachers.ts` | `classes_teacher` → `ClassTeacher` | 08a(class)·02(user) | ⚠️ 间接 |
| 08d | `08d_schedules.ts` | `classes_schedule` → `Schedule` | 08a(class)·02(user 教师/助教)·06c(classroom)·01(dept/org) | ✅ schedules 受 RLS |
| 08e | `08e_attendances.ts` | `classes_attendance` → `Attendance` | 08d(schedule)·03(student)·01(org) | ✅ attendances 受 RLS |
| 08f | `08f_backfill_period_classid.ts` | 回填 `OrderItemPeriod.classId` | 08a(class)·03(student)·06_products(spu→course) | 业务键匹配，无新表 |

每脚本写 idmap key：`class`(08a) / `classTeacher`(08c) / `schedule`(08d) / `attendance`(08e)；08b 用 `@@unique([classId,studentId])` 幂等，08f 不写 idmap。

---

## 2. 状态/枚举映射表（官方 system_dict_data 佐证）

### 2.1 `classes_info.status` → `Class.status`
`1①待开课→0` · `2②开课中-有座→1` · `3③开课中-无座→2` · `4④已结课→3`
（数据佐证：status=4 的 101 班全部 end_time<now；1/2/3 全部 end≥now）

### 2.2 `classes_student.status` → `ClassStudent.status`
`1在读→1` · `其余(0/2/3/4/5/6 未就读/暂停/退出/退费/调班/其它)→2已退课`（dept=114 实测全=1）

### 2.3 `classes_schedule.status` → `Schedule.status`
`0未上课→0未开始` · `1已上课→1已完成` · `2暂停→0未开始`(新无暂停) · `3已取消→2已取消`

### 2.4 `classes_attendance.status` → `Attendance.status`
`0未点名→0` · `1到课→1` · `2迟到→2` · `3请假→3` · `4缺课→4` · `5已补课→1到课`
⚠️ **实测有 status=6(901)/7(184)/8(27)，超出字典 0-5（占 2.6%）** → 08e 实现时先探 absent_type 组合细化语义，暂保守映射到 0（未点名/未知），并 log 计数不静默。

### 2.5 `season_tag` 解析（复用 05_orders 的 parseSeasonTag）
- `YYYY_{spring/summer/autumn/winter}` → {season, seasonYear}（seasonal 班）
- `YYYY_Y`（全年班，dept=114 有 42 班，含用户截图那类）→ **season=null + seasonYear=YYYY**（rolling 语义）
- 抽到 `lib/season.ts` 共享，08a 与 05_orders 同一真相源（避免口径漂移）。

---

## 3. 字段映射（要点）

### 08a `classes_info` → `Class`
```
no ← no（@unique，跨校区可能撞 → 用 idmap 幂等 + DB 自然键 no 兜底）
name ← name；courseId ← spu.idmap[course_id]；categoryId ← category.idmap[category_id]
classroomId ← classroom.idmap[classroom_id]；campusId ← dept；organizationId ← org（RLS 必填）
season/seasonYear ← parseSeasonTag(season_tag)；seasonTag ← season_tag（原值留兼容）
subCategory ← stage_tag；level ← course_tag；maxStudent ← max_student
deduct ← deduct（round）；totalPeriod ← full_targeted_class_hour（round）；benefit ← benefit
status ← 映射(§2.1)；startTime/endTime ← start_time/end_time；createdBy ← creator（旧userId→user.idmap，未命中留 null）
```
门禁：RLS 可见性（org 上下文 count==本批）+ 退化基线（迁入数≥旧库 deleted=0 行数）。

### 08b `classes_student` → `ClassStudent`
`classId ← class.idmap[classes_id]`（未命中跳过+log）· `studentId ← student.idmap[student_id]`（未命中跳过+log）· `status ← 映射(§2.2)`
幂等：`upsert({classId_studentId})`。`deducted_period/deducted_tuition` 新模型无字段（课时走 ClassHour 体系），弃。

### 08c `classes_teacher` → `ClassTeacher`
`classId ← class.idmap` · `userId ← user.idmap[user_id]`（未命中跳过+log，跨校区教师可能未迁）· `type ← type`（主讲/助教）
幂等：`@@unique([classId,userId])`。

### 08d `classes_schedule` → `Schedule`
`classId ← class.idmap` · `campusId/organizationId ← dept/org`（RLS）· `scheduleDate ← schedule_date` · `startTime/endTime ← "HH:mm"`（旧 time → 截 5 位）· `teacherId ← user.idmap[teacher_id]` · `assistantId ← user.idmap[assistant_id]` · `classroomId ← classroom.idmap` · `deduct ← deduct` · `status ← 映射(§2.3)` · `no ← no`（@unique，未必有→生成兜底）· `remark ← topic/remark`
门禁：RLS 可见性 + 退化基线。

### 08e `classes_attendance` → `Attendance`
`scheduleId ← schedule.idmap[schedule_id]`（命中 99.8%，未命中跳过+log）· `studentId ← student.idmap` · `status ← 映射(§2.4)` · `deduct ← deduct`(round) · `snapPeriodRemains ← snap_period_remains` · `snapTuitionRemains ← yuanToFen(snap_tuition_remains)` · `organizationId ← org`（RLS）· `no ← no`（@unique，未必有→生成兜底）
门禁：RLS 可见性 + 退化基线（≥99% 旧行，扣除孤儿 schedule）。

### 08f 回填 `OrderItemPeriod.classId`（增强）
对每条 `classes_student`（含 class+student+course_id→spu→courseId）：
1. 解析班级 season/seasonYear（从 classes_info.season_tag）
2. 查 `OrderItemPeriod` where `orderItem.courseId == courseId` AND `orderItem.order.studentId == studentId` AND `season<=>班级season` AND `seasonYear<=>班级seasonYear` AND `classId IS NULL` AND `refundedAt IS NULL`
3. 命中唯一 → 回填 `classId`；命中多条 → 取 seqNo 最小未选班者，log 歧义；命中 0 → 跳过 log
门禁：回填数统计 + 歧义/未命中分类计数（不静默）。**纯写 classId 单字段，不动其它**。全程 dry-run 预览命中率再 apply。

---

## 4. 落地顺序（dev 先行，每步 dry-run→apply→verify）
1. 抽 `lib/season.ts`（parseSeasonTag 共享）；05_orders 改 import（零行为变化，回归验证）
2. 08a → verify-migrate-phase8a-classes.mjs
3. 08b → verify（班级学生数 + 在读过滤 + getClassStudents 取数正常）
4. 08c → verify（教师关联）
5. 08d → verify（排课数 + 日期/教师/教室命中）
6. 08e → verify（考勤数 + status 分布 + schedule 关联）
7. 08f → verify（classId 回填率 + 歧义计数 + 不变量：回填后 period 仍属同 student/course）
8. 编排器 migrate-campus.ts STAGES 加 08a-08f（deps 正确）+ migrate-all.ts 同步
9. dev 全链回归（migrate-campus --dept=114 --apply）
10. **汇报用户 → 批准后 prod**（自动 pg_dump + 全链 verify --prod）

---

## 5. 风险与护栏
- **跨校区 no/教师未迁**：用 idmap 未命中跳过+log，不 throw（兼容多校区分批）。
- **全年班 season=null**：08f 回填时 null<=>null 匹配更宽 → 加 courseId+student 双锚 + seqNo 排序去歧义。
- **考勤 42549 行性能**：批量 createMany 分块（如 1000/批）+ 事务 timeout 已 600s。
- **status 6/7/8 边角**：先探查再保守映射，log 计数，不静默吞。
- **RLS 门禁**：classes/schedules/attendances 必填 organizationId + assertVisibleInTx（事务最后一步）。
- **幂等**：idmap 优先 + DB 自然键兜底 + commit 唯一性/可见性断言（三层，沿用框架）。
- **零副作用**：08 全是新增阶段，不改既有 6 阶段逻辑（仅 05_orders import 抽取 season，回归验证）。

---

## 6. 待办（checklist）
- [x] lib/season.ts 抽取 + 05_orders 改 import + 回归（parseSeasonTag 单测 10/10，05_orders dry-run 不变）
- [x] 08a_classes.ts（dev：143 班，状态/季节分布吻合，外键 0 未命中，RLS 143/143）
- [x] 08b_class_students.ts（dev：1506，仅跨校区学生 34 跳过）
- [x] 08c_class_teachers.ts（dev：141 主讲，仅 2 教师未迁）
- [x] 08d_schedules.ts（dev：3151，已完成 2231，仅 35 跨校区教师留 null，RLS 3151/3151）
- [x] 08e_attendances.ts（dev：39416，分批 20，RLS 39416/39416；status 6/7/8 共 1094 归 0）
- [x] 08f_backfill_period_classid.ts（dev：回填 957 **+ 同步 consumedHours**（937 有消耗/36080 课时/clamp 121）；表面 62% / 真实 94%，未命中 522 是"导入默认"占位 spu637 status=-1）
- [x] verify 全绿：phase8abc 11/11 + phase8def 14/14 = **25 项**（含班级详情闭环复现截图 + consumedHours 防资损）
- [x] 编排器 STAGES 挂载（08a-08f，deps 正确）+ dev 全链回归
- [x] prod 投产（2026-06-08，dept=114 斗门珠峰）：班级 143 / 学生 1506 / 教师 141 / 排课 3151 / 考勤 39416 / 回填 954（consumedHours>0 = 937）；pg_dump 备份 `premig_08a_classes_d114_2026-06-08_073425.sql.gz`（12M）；verify **16/16 全绿**；隧道已关闭
- [x] **其余 14 校区 prod 投产（2026-06-09）✅**：113 斗门井岸 + 115-121 珠海/中山/东莞直营 7 个 + 122-127 加盟 RLS 6 个。**全量合计：班级 1730 / 学生 18008 / 教师 1733 / 排课 30127 / 考勤 337899 / 回填 12095**。逐 dept `verify-migrate-phase8.ts --dept=N --prod` **全部 19/19 全绿**（127 东莞星河城 18/0：0 已结课班，条件断言跳过）。整库 pg_dump 一次兜底 `premig_08a_classes_d113_2026-06-09_114235.sql.gz`（13M），其余 dept `--skip-backup` 复用。126 榆林 08f 遇 `Connection lost` 瞬断 → 幂等断点续跑 `--from=08f_backfill_period_classid` 恢复。隧道已关闭。

### 其余校区收尾要点（2026-06-09）
- **verify 参数化重写**（`verify-migrate-phase8.ts`，取代 3 个 114 硬编码 .mjs）：期望值查旧库 + 用迁移自身 idmap（03_students/02_users）**精确预测可迁集合**，班级/学生/教师/排课/考勤全部 `==` 断言、无百分比地板。dev+prod 双模式（`--prod` 走隧道 superuser）。
- **考勤跳过双因子精确分解**（差点误判 bug）：吉大初看跳 20%，定位为 ① **孤儿排课**（考勤指向 `sc.deleted=1` 软删排课，08d 只迁 `sc.deleted=0`，`Attendance.scheduleId` 必填→不可迁）+ ② **跨校区学生**（student_id 不在本校区 idmap=已在别校区迁）。idmap 精确算出的可迁数与迁入数**逐 dept 完全相等**，零数据丢失。verify 期望 JOIN `classes_schedule sc ON sc.deleted=0` + 过滤 `student_id ∈ idmap`。
- **闭环检查对全已结课小校区降级**：神木新村 6 班全已结课/学员课时已消耗完 → 闭环改为硬断言「ClassHour 取数链通（账户命中）」而非「非零剩余」，剩余课时多少是数据本身。
- **加盟 RLS 首次多校区投产**：6 独立 org（WHZN/XAQJ/SM×2/YLGX/DGXHC）的 08a/08d/08e `organizationId + assertVisibleInTx` 门禁逐批正确放行。
- **🔴 Codex stop-time 修复（已上线防误重跑守卫，两轮）**：教务层幂等仅在「首次迁移无运营数据」时安全；上线后误重跑（如 `migrate-campus --from=08a`）会破坏运营数据。**第一轮**只守 08e（先删后插删新点的名）/ 08f（reset 冲掉选班·消耗）；**第二轮 Codex 纠正**：08a-08d 的 upsert-update 会**全字段覆盖**已迁行（08a 班级名/状态/时间、08b 学员状态、08c 教师、08d 排课），且**排在 08e/08f 之前先动手**——「不删除≠不破坏」。最终：抽 `assertNotLiveRerun(opts, existingCount, noun, risk)` 共用 helper，**全部 08a-08f** 在写库前检查「目标已有本阶段数据」→ 拒绝除非 `--force-rerun`，链在 08a 即 fail-fast（守卫在 runInTx 前，零写入）；flag 经全部 08 阶段 boolFlags + migrate-campus（透传全部 08）+ migrate-all（KNOWN_FLAGS）端到端打通。首次迁移初始为 0 不触发。dev 验证：全链重跑在 08a 拦截、08b/08d 直接调用拦截、`--force-rerun` 绕过成功、各路径后 verify 19/19 无损。详见 lessons #266。
- **🔴 Codex stop-time 修复（跨校区借读关系/考勤被永久跳过，2026-06-09）✅ dev+prod 已修**：逐 dept 迁移用本校区 03_students idmap 解析学生，借读生（班级在 dept A、学籍挂 dept B）在 A 迁移时 `skipNoStudent`、在 B 迁移时其 A 的班根本不被碰 → **关系/考勤被任何 dept 都覆盖不到 = 永久丢失**（07k 探针量化：迁移范围 333 班级学生 + 7100 考勤孤儿，234 孤儿生各关联唯一其它 dept）。教师无此问题（02_users 已按班反查纳入借读教师，08c 零改动）。修复路线2：新增 `IdMapStore.loadGlobalStudentMap()`（合并全部 dept 的 03 idmap），08b/08e/08f 解析学生「本校区优先→全局兜底」连到所属 dept 已建 Student（不重建，关系经 classId/organizationId 归 A 借读校区）。verify 期望值同步改全局 idmap 口径（否则修了数据期望没跟上会误报）。**dev** 普通 `--force-rerun` 全链重迁 08b/08e/08f × 15 dept，verify 15/15 全绿。**prod**（已运营，绝不 reset/先删后插）新增 `--orphans-only` 纯增量模式：跳过 #266 破坏性守卫 + 只处理借读行（`!isCross→skipLocal`）+ 08b 已存在跳过/08e `no @unique` 去重只插缺失/08f `updateMany(classId:null)` 只填未选班期（已选班=运营数据自然跳过不覆盖）。一次 pg_dump（`premig_xcampus_orphans_20260609`，23M）+ 全 15 dept `--orphans-only --apply --skip-backup`：补 **333 班级学生 + 7090 考勤 + 134 期 classId**，每 dept RLS 可见性实际==期望、「已选班跳过 0」、prod verify 15/15 全绿。详见 lessons #267。
- **🔴 Codex stop-time 二修（冷启动顺序依赖，2026-06-09）✅**：上一条只验证「dev/prod 已全迁完后跑 08b/08e/08f」全绿——**漏掉冷启动**：`migrate-all` 逐 dept 跑完整链，dept A 的 08b 执行时后序 dept B 的 03 idmap 还没生成 → 全局兜底读不到 B 学生 → A 班里学籍挂 B 的借读生照样 skip（只有最后一个 dept 看得到全部 idmap）。修复：`migrate-all` 主循环后追加 **sweep 段**——全部 dept 链跑完（03 idmap 齐备）后，对已迁全部 dept 统一跑 `08b/08e/08f --orphans-only`（幂等纯增量，只补主链按顺序漏掉的，不碰存量；范围=08a+03 idmap 双落库的 dept，覆盖全量+增量加 dept 双向）。dev 双验证：①全 15 dept sweep 幂等空跑（新建 0/已存在 N，N 累计 333）②冷启动丢失→恢复闭环（`07l` 删 dept125 5 条借读→verify 失败 `班级学生 35/40`→sweep 补回→复绿 19/19）。详见 lessons #267 二修段。
- **🔴 Codex stop-time 三修（sweep 失败的安全恢复路径，2026-06-09）✅**：二修把 sweep 内联进 migrate-all 末尾，但失败提示「重新执行 migrate-all」走不通——不带 `--force-rerun` 被 08a #266 守卫拦在主链、带 `--force-rerun` 破坏性重迁全部 dept。**没有"只重跑 sweep"的入口 = 恢复路径名存实亡**（sweep 45 次 spawn 串行，prod 易遇 #264 隧道瞬断）。修复：加 `--sweep-only` 模式——`if(!sweepOnly)` 包住前置守卫+主循环，仅跑 sweep 段；纯增量幂等、不碰主迁移、已补部分自动跳过 = 失败独立续跑入口 + 增量加 dept 补齐入口。配套：sweep-only --prod --apply 首个 spawn 自做 pg_dump（无主链快照兜底）/ --list 仅打印 dept / 空范围显式报错 / 失败提示改推 `--sweep-only --apply` + 警告勿重跑全链。验证：--sweep-only --list 打印 15 dept 不执行；删 dept125 5 条→`migrate-all --sweep-only --apply`→仅 125「新建 5」其余幂等→verify 复绿 19/19。详见 lessons #267 三修段。
- **🔴 Codex stop-time 四修（--sweep-only 无视已解析校区范围，2026-06-09）✅**：三修的 sweep 范围硬编码 `allDepts.filter(idmap)`，无视 `--depts/--from-dept` 解析出的 `depts` → `--sweep-only --depts=125` 计划头打「本次校区:125」却实扫 15 个 = 计划骗人。修复张力：不能简单只扫 depts（正常收口 sweep 必须扫 allDepts，否则 --from-dept 续跑漏前序已迁 dept 的借读）。方案 `sweepBase = sweepOnly ? depts : allDepts`——sweep-only 尊重用户范围（计划==执行）、正常收口扫全部已迁（续跑前序+双向完整），都再过滤 08a+03 idmap 双落库。配套：缺 idmap 的请求 dept 显式告警不静默 / banner 注明范围语义。验证：--sweep-only --depts=125 计划与 sweep 范围都=125、实测仅 1 次 08b spawn、补回 5、复绿。详见 lessons #267 四修段。
- **🔴 Codex stop-time 五修（失败续跑提示扩大用户范围，2026-06-09）✅**：四修让 sweep-only 尊重 --depts，但失败提示仍给越界命令——裸 `--sweep-only --apply` 展开全部 15、`--from-dept=N` 按 allDepts 切片无视子集。用户 `--depts=125,126` 失败在 126 照提示续跑会扫到范围外（prod 即未授权校区写库）。修复：续跑范围=本次 sweepDepts 中失败 dept 起的剩余切片 `slice(indexOf(dept))`，拼显式 `--depts=<剩余>`，严格 ⊆ 本次范围、天然跳过已补、含失败 dept（幂等）；正常收口同理（剩余=allDepts 尾段）。验证（受控失败：临时移走 dept126 08d idmap 使 08e 抛错）：`--depts=125,126,127` 失败在 126 → 续跑提示恰为 `--depts=126,127`。详见 lessons #267 五修段。
- **🔴 Codex stop-time 六修（续跑提示把 dry-run 升级成写库，2026-06-09）✅**：sweep 在 --sweep-only dry-run（无 --apply）下也执行预览，但五修续跑提示硬编码 `--apply` → 用户只读预览失败照提示续跑会把 dry-run 升级成真实写库（prod 尤危）。修复：续跑命令 `--apply` 改 `${apply ? " --apply" : ""}` 保持本次模式 + 文案分模式（"续跑" vs "重跑预览不写库"），与主循环失败提示写法对齐。验证（受控失败 dry-run/apply 各一次）：dry-run 提示 `--depts=126,127`【无 --apply】、apply 提示 `--depts=126,127 --apply`【含 --apply】。详见 lessons #267 六修段。

### 施工记录补充（dev 实证）
- **状态映射经官方 system_dict_data 佐证**：classes_status(1234)→Class(0123)、schedule_status(0123)、classes_attendance_status(0-5)、teacher_type(班主任/上课老师/助教)。
- **"导入默认"占位 spu637**（status=-1，name="导入默认"）：522 条班级学生购课指向它，无真实课程/订单，回填无法命中属正确（非 bug）。
- **考勤 status 6/7/8**（1094 条 2.6%，超官方字典 0-5）：暂保守归 0（未点名），语义待后续确认（可选优化）。
- **三处口径收紧**：08b/08c/08d/08e/08f 查询均加 `ci.deleted=0`，与 08a 班级范围严格一致（排除指向已删班级的孤儿记录）。
- **🔴 Codex stop-time 修复①（08f 同步 consumedHours）**：回填 classId 必须同步历史消耗，否则已结课期显示"满额剩余/未消耗" → 误判可整额退（**资损**）/可改班（route.ts:62）/整期转。修复：`consumedHours = min(round(deducted_period), periodHours)` + apply 前幂等重置（恢复 classId=null+consumedHours=0 再重算，否则已填 classId 的期不再是 classId:null 候选）+ OR 候选让 dry-run/apply 口径一致。验证：已结课班 891/891 期 consumedHours>0，样本期剩余 0/30。
- **🔴 Codex stop-time 修复②（08f 事务化）**：reset(updateMany) + 957 逐条 update 原非同一事务 → 中途失败留"重置完只回填一半"脏态。重构为三段式：①事务外预加载本校区学生全部候选期（1 次 findMany）②纯内存匹配收集计划 ③`runInTx` 单事务内 reset + 批量 update（原子，失败整体回滚）。事务内查询从 ~2500 压到 ~958（避 prod 隧道 timeout）。歧义 tie-break 加次级 id 排序保证可复现（连续 2 次 dry-run 一致）。详见 lessons #264。
- **🔴 Codex stop-time 修复③（08f 仅回填已支付订单期）**：原匹配未过滤订单状态 → 待支付订单（status=0）期也被回填 classId+consumedHours，违反「未支付无课时禁止选班」。修复：候选加 `order.status∈{5,10,20}`。回填 957→**954**（纠正 3 条待支付误填），**歧义 263→115**（待支付重复期干扰消除）。dev 订单 {0:256, 10:1678}。verify 增 `onUnpaid===0` 断言。phase8def 升至 **15 项**。
