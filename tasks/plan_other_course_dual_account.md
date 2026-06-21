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

---

# Part E — 文件持久化：章/签名 re-host 七牛（永久生效）（决策 2026-06-20 晚）

## 背景
- 迁移把 `campus.contractSealUrl`（公章）/ `agreement.signatureUrl`（签名）/ `course.picUrl`（课程图）**只指向旧 CDN** `statics.beloveddrama.com`（已实证存活 HTTP 200，本乐自有域名）。
- 风险：旧系统/CDN 一旦关停，未 re-host 到七牛的章/签名永久丢失。
- 已有 2 个 **admin 手动路由**做收编（fetch 旧 CDN → `uploadBufferToQiniu` → 回写 `/api/file/{key}`，dryRun 默认 + 幂等只扫 http 外链）：
  - `migrate-campus-seals`（公章 → `system/seals/...`）
  - `rehost-agreement-signatures`（签名 → `agreements/signatures/...`，limit 分批）
- 缺口：手动触发、重迁后易遗忘 → 不"永久生效"。

## 目标（用户决策 2026-06-20，已对齐）
- **迁移历史对象**：除「课程相关」外全部搬七牛 + 改 DB 链接。本轮命中（dev 实测 http 外链数）：校区公章 `campus.contractSealUrl`(10) + 合同签名 `agreement.signatureUrl`(7959)。
- **新系统新建的任何对象（含课程图、头像）**：一律七牛存储+读取（`generateUploadToken` 出口，现状已满足）。
- **「持久化」两层含义**（用户强调）：① 以后**每次迁移都自动**搬七牛（不靠手动）；② 新系统**从七牛读**（DB 存 `/api/file/{key}`，`/api/file` 路由签发七牛私有 URL）。

## 方案（对齐后）
**硬约束**：prod 七牛凭据只在 prod 容器内，本地 `migrate-all` 无 → re-host **必须容器内执行**（用容器各自 dev/prod 凭据）。
1. **系统侧（TS）** ✅ 已完成：`src/services/file-rehost.service.ts`（章+签名 re-host 单一真相源）+ admin 两路由复用 — UI 手动入口。
2. **自动化（容器内 CJS CLI）**：`scripts/rehost-legacy-files.cjs`（仿 `seed-prod.cjs`，`node` 直跑，require `@prisma/client`+`qiniu`，连 DIRECT_URL superuser 绕 RLS 扫全量）：扫 章+签名 http 外链 → 下载旧 CDN → 上传七牛 → 回写 `/api/file/{key}`。分批+并发（7959 签名）。**不碰 picUrl/avatar**。幂等只扫 http 外链。
3. **接进迁移流程「每次自动」**：dev = `dev-rehearsal-remigrate.sh` 末尾 `docker exec app-claude node …rehost.cjs`；prod = `deploy.sh prod rehost-files` 子命令（docker cp cjs → docker exec node）+ 写进 runbook A 阶段（A4 后自动）。
4. **新系统从七牛读**：re-host 后 DB=`/api/file/{key}` → `/api/file` 路由从七牛取，天然满足。

## 暂不迁移 TODO（维持旧 CDN / 以后视情况，用户 2026-06-20）
- [ ] `course.picUrl` 课程封面（34）+ 其它课程相关图 —— 课程相关，**永久留旧 CDN**（除非以后再定）。
- [ ] 头像 `avatar`（员工 9 / 学生 `students` / 家长 `member_users`）—— 暂不迁，以后视情况。
- 注：仅指**迁移历史数据**；新系统新建的课程图/头像仍走七牛，不受影响。

## 执行顺序（建议）
1. 先完成 prod 三桶重迁 **A3（字典 restore）→ A4（migrate-all）** 恢复 prod 数据（URL 指活着的旧 CDN，prod 立即可用）。
2. 再开发 Part E（re-host 固化）→ dev 彩排验证（章/签名上 dev 七牛）→ prod 跑一次 re-host（持久化存量）。之后重迁自动生效。
   - 理由：re-host 依赖 A4 迁入的 campus/agreement 数据；prod 不宜长期空窗；旧 CDN 活着，re-host 不紧急可紧随。
