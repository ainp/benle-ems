# 方案：其他课程纳入双账户（恢复三桶）+「正规课→常规课」改名 + 从头重迁

> 决策日期 2026-06-20（用户拍板）。Phase 1 规划文档，待用户确认后进入 Phase 2 执行。

## 0. 已确认的决策（用户原话归纳）

1. **三类统一双账户规则**：英文戏剧 / 中文戏剧 / 其他课程，**全部按同一规则**：
   - rolling（全年/不分季节）→ **常规课**
   - multi-seasonal 春 / 秋 → **常规课**
   - multi-seasonal 暑 / 寒 → **假期课**
   - ⚠️ 这套规则 = 现有 `seasonToAccountType` 全局纯函数，**账户判定逻辑一行都不改**。
   - ⚠️ 推翻最早「中文戏剧统一常规课」的说法 —— 中文戏剧也分常规/假期。
2. **周边产品(63) 维持现有迁移方式不动**（`COURSE_CATS` 含 71/76/78；`ROOT_CAT_COURSE_NAME` 把 63 课时账户并入「其他课程」）。
3. **只迁历史**，不碰活跃 seed 目录②（`seed-data/course-catalog.cjs`）。
4. 大改动，改完 **db-reset + 从头全链重迁**（铁律 / lessons reset-remigrate）。
5. **season-override（spu 747「26年暑期戏剧有课堂」`season_tag=2026_Y`）经用户确认为误判**（2026-06-20）：`2026_Y` 全年标记本就该归常规课（`parseSeasonTag('2026_Y')→null→常规课`），无需特殊覆盖。该方案彻底放弃，git AD 残留（`lib/season-override.ts` + `plan_season_override.md`）已从暂存区移除，迁移链路无任何 `resolveSpuSeason` 引用。

## 1. 核心发现（降低工作量预期）

- 你要的「三桶」**正是 2026-06-18 之前的设计**，当天被决策③主动缩成两桶。本次是**恢复三桶**。
- 「加三桶」单源驱动：`DUAL_ACCOUNT_LEGACY_ROOT_NAMES`（`scripts/migrate-legacy/lib/course-fallback.ts:26`）是唯一真相源，06m/08a/06n/06p 全靠它，**改一个常量即全链生效**。
- 历史归账只认①【历史】品类 + 白名单，**不依赖活跃 seed 规格**，所以迁移现在就能做。

---

## Part A — 改名「正规课」→「常规课」（G0）

**只改中文 label / 文案 / 注释，枚举值 `regular` 绝不动**（英文 key + DB 值）。

运行时可见 label（必改）：
- [ ] `src/lib/account-type-constants.ts:14` `ACCOUNT_TYPE_LABELS.regular`（**主源**）
- [ ] `src/services/class-hour-balance.service.ts:126`
- [ ] `src/app/(dashboard)/students/[id]/tab-class-hours.tsx:17` `ACCOUNT_LABEL`
- [ ] `src/app/(dashboard)/orders/[id]/OrderClassHours.tsx:26` `ACCOUNT_LABEL`
- [ ] `src/app/(dashboard)/classes/class-table.tsx:88` 三元渲染
- [ ] `src/app/(dashboard)/classes/class-dialog.tsx:238,240` placeholder + SelectItem
- [ ] `src/app/(dashboard)/classes/use-class-crud.ts:208` toast.error
- [ ] `src/services/class.service.ts:171` error message

注释/活文档（同步改，认知一致）：
- [ ] `account-type-constants.ts` / `account-type.ts` / `schema.prisma` / `schemas/class.ts` / 相关 page/dialog 注释
- [ ] `scripts/migrate-legacy/lib/course-fallback.ts` / `06m` / `08a` / `06n` / `06p` 注释
- [ ] `docs/prod-remigration-and-dev-mirror-runbook.md`

**不改**：枚举值 `regular`；`tasks/lessons.md`、`MEMORY.md`、历史 `plan_*.md`（保留历史原貌）。
**已核实无影响**：`ACCOUNT_TYPE_LABELS` 是代码常量非 DB 字典；DB seed 无「正规课」字符串；小程序 `ems-mini` 无该 label。

---

## Part B — 其他课程纳入双账户（加三桶 G1+G2）

核心改动（2 处）：
- [ ] `scripts/migrate-legacy/lib/course-fallback.ts:26` `DUAL_ACCOUNT_LEGACY_ROOT_NAMES` 加 `"【历史】其他课程"` + 更新 docstring（决策④恢复三桶，标注用户 2026-06-20）
- [ ] `scripts/verify-dual-account-migration.ts` 的 `LEGACY_ROOT_NAMES` 副本同步加 + 改注释（line 28）

自动生效（**不改逻辑**，仅注释措辞「两桶→三桶」）：
- 06m_class_hours.ts（其他课程课时打 accountType）
- 08a_classes.ts（其他课程班级打 accountType）
- 06n_dual_account_whitelist.ts（白名单纳入【历史】其他课程 id；收窄收敛逻辑不再剔除它）
- 06p_backfill_account_type.ts（重迁用不上，但常量一致不留隐患）

**不动**：`ROOT_CAT_COURSE_NAME`（周边63→其他课程）、`COURSE_CATS`（71/76/78）、`DEFAULT_DUAL_ACCOUNT_ROOT_CATEGORY_IDS`（seed 活跃②）。

---

## Part C — 从头重迁（dev 先行）

- [ ] tsc 全绿（改名 + 三桶后）
- [ ] dev db-reset + 全链重迁（dev 须 prod 完整镜像，非 seed.ts）—— 按 `docs/prod-remigration-and-dev-mirror-runbook.md`
- [ ] prod 重迁走 cutover SOP（`plan_migration_cutover_sop.md`）+ pg_dump 门禁（**单独环节，dev 验证全绿后再议**）

## Part D — 验证

- [ ] `scripts/verify-dual-account-migration.ts`（三桶版）全绿：隔离风险=0、反向一致性=0、accountType↔seasonTag 一致
- [ ] 其他课程课时：之前 `accountType=null` → 现在有值；暑/寒→holiday、春秋/rolling→regular
- [ ] 白名单含 3 个【历史】id（英文/中文/其他课程）
- [ ] UI 抽查：含「其他课程」课时的学生 → 课时页/订单页显示「其他课程·常规课/假期课」账户池；label 全显示「常规课」
- [ ] 对账：其他课程 768 行 + 周边并入 262 行 periodRemains 守恒（06m 对账门禁兜底）

## 风险

1. 改名零 DB/枚举影响，低风险。
2. 其他课程订单详情页显示口径由「逐条课时」→「账户池」（预期 UI 变化，需抽查确认）。
3. prod 已上线，重迁 prod 是大动作 —— 严格走 cutover SOP，dev 全绿后单独评估 prod 时机。
