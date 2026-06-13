# 迁移「人工核验体系」重规划（2026-06-12）

> 触发：orphan_classhour_manual_prod.csv 全是 cuid 人没法用；用户要求把迁移全链（学生/订单/课程/班级/排课…）的人工核验物彻底重新规划。当前为试迁移，未来正式迁移必须直接受益。

## 一、现状盘点

| 核验物 | 生成阶段 | 状态链 | 键是否人类可用 | 问题 |
|---|---|---|---|---|
| school_alias_draft/worklist/filled/reviewed（×15 dept） | 03b | draft→worklist→filled→reviewed 四态闭环 | ✅ 脏名/候选校名/学生数 | 文件散落 `_data/` 与仓库根两处；×15 dept 无汇总视图 |
| course_merge_draft→reviewed | 06b | 两态闭环 | ✅ spu 名称/季节/价格 | 良好（85 行一次性），但 spu 637「导入默认」被生成器漏掉 → classhour 孤儿根源之一 |
| wuhan_missing_schools_to_add | 一次性 ad-hoc | 单文件 | ✅ | 无登记，靠记忆 |
| orphan_classhour_manual_{dev,prod} | patch v1（2026-06-12） | 单文件 | ❌ 全 cuid | **本不该存在**：旧库 course_id + root_category_id 真值键可让 807→0 |
| 其余全部阶段 skip/miss/noMatch 计数器 | 01~08 全链 | ❌ 仅 console 打印 | ❌ 无清单 | **静默丢弃**：02 用户、03 学生跳过、04 营销、05 订单 orderItem 21.5% 未命中（classhour 孤儿的上游）、06 payments、07 members、08a-f 教务 noMatch/ambiguous |

## 二、设计原则（5 条铁律）

1. **机器优先穷尽**：任何「未命中 → NULL/跳过」前必须穷尽旧库真值键（本次教训：`student_class_hour.course_id` + `root_category_id` 两个现成字段 06m 一个没用）。人工清单是最后手段，不是默认出口。
2. **人类可用键铁律**：所有核验物必须含【学生姓名/手机号/校区名/旧系统业务 ID（旧 UI 可查）/订单号 orderNo/班级名】等人能定位的列；cuid 只作为机器回灌键放最后一列。
3. **三态闭环统一命名**：`<阶段>_<主题>_worklist.csv`（待人工：上下文列 + 机器建议值 + 空决策列）→ `<...>_reviewed.csv`（人工终审）→ 消费脚本读 reviewed 回灌。统一收口到 `_review/` 目录（draft 类机器中间产物留 `_data/`）。
4. **零静默丢弃**：每阶段结束「未解决残留」计数 >0 时强制落盘 worklist 并非零退出码警示；编排器 migrate-campus/migrate-all 末尾汇总打印全链残留面板。
5. **登记簿**：`scripts/migrate-legacy/README.md` 增「人工核验物登记簿」表：核验物 / 生成脚本 / 消费脚本 / 键 / 状态（待人工·已终审·已回灌）。

## 三、工作项

- **W1 修 06m 根因**：courseId 解析链 ① orderItem 命中继承 → ② 旧 `course_id` 经 06_products spuMap → ③ `root_category_id` 四桶映射（65→【历史】英文戏剧 / 62→其他 / 66→中文戏剧 / 63 周边→其他）→ ④ 残留落人类可读 worklist（预期 0）。
- **W2 patch v2 现库收尾**：dev+prod 全部迁移课时行按 W1 链重算期望 courseId——807 条 NULL 清零；v1 经验回填与旧库真值不一致的行校正；输出对账报告（改动明细人类可读）。完成后现库 ≡ 修复后 06m 全链重迁结果，**无需重置数据库**。
- **W3 通用核验物 lib**（`lib/review-csv.ts`）：`enrichStudents(ids)` → 姓名/手机/校区名/旧学生ID；`enrichOrders(ids)` → orderNo/金额/状态；`enrichClasses(ids)` → 班级名/校区；统一 `writeWorklist(phase, topic, rows)`（命名/目录/登记簿自动追加）。
- **W4 全阶段静默丢弃点改造**：先出**盘点报告**（每阶段每计数器的真实残留量 + 业务后果分级 P0~P3），按报告把高危点接 worklist（用 W3 lib）。已知头号目标：05_orders orderItem 未命中 21.5%（classhour 孤儿的上游，还影响退费/转期溯源）。
- **W5 文档与编排器收口**：README 登记簿 + 编排器残留汇总面板 + 「未来正式迁移 SOP」人工核验章节。

## 四、执行批次（建议）

- **批次 1（本次）**：W1 + W2 + W3 —— classhour 彻底闭环 + 通用地基。验证：dev/prod 孤儿=0、人工清单删除、张颜麟等抽样不回归。
- **批次 2**：W4 盘点报告先行（只读，量化每阶段残留），用户按报告拍板改造范围。
- **批次 3**：W5 文档收口。

**重置重迁的判定**：批次 1 完成后现库与重迁等价，试迁移阶段无需重置；未来正式迁移自动走修复后的 06m + worklist 体系。若用户仍想用一次 dev 全链重迁做端到端背书，修好的 06m 直接支持（任选）。
