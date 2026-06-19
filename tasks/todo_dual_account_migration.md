# TODO：把迁移数据也纳入双账户（正规课 / 假期课）—— 烧进迁移编排器

> 状态：**Phase 1 规划 · 待用户最终批准后开工**（未写任何业务代码）
> 分支：`refactor/dual-account`（接续双账户主线，见 `plan_dual_account.md` / `todo_dual_account.md`）
> 关联记忆：[[migration-driven-dev]] · [[reset-remigrate-on-code-change]]
> 路线：**方案 A（原地转换）+ 前者（烧进迁移编排器 + 全链重迁）**，非一次性回填脚本。

---

## 0. 一句话目标

让 8739 条迁移 `ClassHour` + 1874 个迁移 `Class` 也带上 `accountType`（正规/假期）+ `rootCategoryId`，
**归账逻辑写进迁移脚本（单一真相源）**：dev 靠 db-reset 全链重迁验证、prod 靠**幂等重跑**就地 UPDATE 拿到归账，不引入任何独立 backfill 脚本（避免「回填 vs 迁移」双真相漂移，同 lessons #242）。

---

## 1. 已锁定决策（用户 2026-06-17 确认）

| # | 决策 | 取定 |
|---|---|---|
| 路线 | 方案 A 原地转换（迁移数据就地变双账户，仍在【历史】品类树下） | ✅ |
| 节奏 | 前者：烧进迁移编排器 + 全链重迁（非一次性回填） | ✅ |
| ① | 白名单由**迁移自己 seed**（按【历史】品类名解析 id 写入 `SystemConfig`，按环境正确） | ✅ |
| ② | 迁移班级**保留** `courseId`/`season`/`seasonYear`，只**新增** `accountType`（不为对齐 P7 清空，留历史/审计） | ✅ |
| ③ | ~~转换范围 = 英文戏剧 + 中文戏剧 + 其他课程 三个【历史】课程桶~~ → **见 ③修订** | ⚠️ |
| ③修订 | **（用户 2026-06-18）转换范围缩为「英文戏剧 + 中文戏剧」两桶**：仅 legacy 65→常规课67 / 66→常规课68 这两类纯戏剧常规课进双账户；**「【历史】其他课程(62)」整桶 + 周边(63) 改走老逻辑(accountType=NULL)**——因为 62 下是戏剧营(70)/中文戏剧营(72)/戏剧社(80)/补充课包(73)/学习力(79)，用户决定这些全走老逻辑。归账维度=英文戏剧(65)/中文戏剧(66) 两个独立 rootCategory 各分正规/假期（决定②a，学生最多 4 戏剧账户）。落点：`DUAL_ACCOUNT_LEGACY_ROOT_NAMES` 删「【历史】其他课程」。 | ✅ |

> **决策③修订背景（2026-06-18）**：原三桶基于「dev 上看到的品类」假设，但查 legacy `product_category` 后确认：① legacy 真实顶级课程品类只有 英文戏剧(65)/中文戏剧(66)/其他课程(62)/周边(63)；dev 上「戏剧表演/体育/音乐/舞蹈/英语/美术」是 **seed.ts 灌的 P6/P7 测试品类**（id=cat_drama 等，非迁移数据），db-reset 后由 seed 重灌、无课时、不在白名单→NULL，不干扰。② 「其他课程(62)」整桶含非戏剧（补充课包/学习力），用户要「仅戏剧类」→ 精确到只取 65/66（其下仅常规课67/68，纯戏剧）。

---

## 2. 现状实测（dev = prod 镜像，2026-06-17 只读审计，作证据）

| 审计项 | 数值 | 含义 |
|---|---|---|
| 活跃 `ClassHour`（`periodRemains>0`） | 8742（迁移 8739，`accountType=NULL`） | 待归账存量 |
| 班级（未删） | 1876（迁移 1874） | 同上 |
| `Class.season` 覆盖 | 100%（autumn 557/summer 419/spring 400/null=全年 283/winter 217） | 班级归账确定、零人工 |
| `OrderItemPeriod.season` 覆盖 | 全有值 | 订单期有据 |
| 旧 `student_class_hour` 每行 | **必有 `season_tag` + `root_category_id`（四桶 65/66/62/63）** | **源头每行单季 → 归账确定、0 拆分、0 孤儿** |

> 关键认知：审计里看到的「2 条跨账户需拆分」「2749 条孤儿无 orderItemId」都是**新系统 join 视角的假象**。
> 迁移源头按 legacy `student_class_hour` 逐行建 ClassHour，每行自带单一 `season_tag` → 天然单账户，**根本不需要拆分/兜底**。

---

## 3. 旧 root_category 四桶 → 归账映射（已实证，`lib/course-fallback.ts`）

| 旧 `root_category_id` | 旧库行数 | 【历史】顶级品类 | 是否纳入双账户 |
|---|---|---|---|
| 65 英文戏剧课程 | 28502 | 【历史】英文戏剧课程 | ✅ |
| 66 中文戏剧课程 | 15 | 【历史】中文戏剧课程 | ✅ |
| 62 其他课程 | 768 | 【历史】其他课程 | ✅ |
| 63 周边产品 | 262 | 【历史】其他课程（兜底课程归此）/ 体验课课程归【历史】周边产品 | ❌ 排除 |

- `accountType` = `seasonToAccountType(parseSeasonTag(season_tag).season)`：春/秋/全年(null)→正规；暑/寒→假期。
- 排除周边 = 那 10 条体验课时（地推/幼儿体验课，剩 54 课时）保持 `accountType=NULL` 走老逻辑，符合 ③，非 bug。

---

## 4. 脚本改动清单（精确落点，已读源码核实）

### 4.0 共享真相源（新增 1 个 const + 1 个 re-export）
- `scripts/migrate-legacy/lib/course-fallback.ts`：加
  ```ts
  // 纳入双账户的【历史】顶级品类名（③ 排除周边）—— 06m 与 06n 共用，单一真相源
  export const DUAL_ACCOUNT_LEGACY_ROOT_NAMES = [
    "【历史】英文戏剧课程", "【历史】中文戏剧课程", "【历史】其他课程",
  ];
  ```
- `scripts/migrate-legacy/lib/season.ts`：`export { seasonToAccountType } from "../../../src/lib/account-type-constants";`
  （`account-type-constants.ts` 是 client-safe 纯函数、零 prisma 依赖，可安全被迁移脚本 import；保证归账纯函数全仓单实现。tsx 路径若不解析 → 退化为本文件内 1:1 复刻 + 单测断言与 src 等价。）

### 4.1 `06m_class_hours.ts`（课时归账，**核心**）
- 启动期：按 `DUAL_ACCOUNT_LEGACY_ROOT_NAMES` 用 `prisma.courseCategory.findMany({ where:{ name:{in}, parentId:null } })` 解析出 `targetRootIds: Set<string>`（缺任一 → throw fail-closed）。
- 预构 `courseId → rootCategoryId` map：一次 `course.findMany({ select:{ id, category:{ select:{ id, parentId } } } })`，`root = category.parentId ?? category.id`。
- loop 内（现有 `resolveCourseId` 拿到 `courseId` 之后）：
  ```ts
  const rootCategoryId = courseId ? (courseToRoot.get(courseId) ?? null) : null;
  const inScope = rootCategoryId != null && targetRootIds.has(rootCategoryId);
  const { season } = parseSeasonTag(h.season_tag as string);
  // ③ 排除周边 / 未解析 → 留 NULL 走老逻辑；命中 → 打账户标记
  data.rootCategoryId = inScope ? rootCategoryId : null;
  data.accountType    = inScope ? seasonToAccountType(season) : null;
  ```
  （加进现有 `data: Prisma.ClassHourUncheckedCreateInput`，line 136-149；幂等 update/create 路径不变。）
- 门禁补充：本批 `count(accountType IS NOT NULL)` ≈ 命中三桶行数；与旧库 65/66/62 行数对账打印。

### 4.2 `08a_classes.ts`（班级归账）
- 已有 `season`（`parseSeasonTag`，line 95/112）+ `categoryId`。
- 在 `data` 对象（line ~110）加：
  ```ts
  accountType: seasonToAccountType(season),  // 春/秋/全年→正规；暑/寒→假期
  ```
- 保留 `courseId/season/seasonYear/categoryId`（决策 ②）。扣课时一旦 `accountType` 非空走 `(rootCat,accountType)`，courseId 自然降级为参考。
- 注：班级归账**不按 ③ 排除**（班级只有 season、无 root_category 桶概念；全部迁移班级都给 accountType）。若某班 `categoryId` 落在周边树，其 root 不在白名单 → 选班/扣课时读路径自然不命中，无副作用。**实现期 verify：统计落在周边树的班级数（预期≈0），>0 则单独评估。**

### 4.3 `06n_dual_account_whitelist.ts`（**新增**，普通阶段，幂等）
> ⚠️ **不可入 `PLATFORM_PHASES`**：该集合被 migrate-campus 默认跳过（catalog 归 seed），06n 入集会默认不跑 → 白名单静默不 seed（Codex stop-review 抓出）。作普通阶段：写无 idmap、每次校区迁移幂等重 seed 全局白名单。
- 按 `DUAL_ACCOUNT_LEGACY_ROOT_NAMES` 解析 3 个【历史】顶级品类 id。
- 读现有 `SystemConfig.dual_account_root_category_ids`（缺则用代码默认 `["seed-cat-en-drama","seed-cat-cn-drama"]`）→ **并集去重** 后 upsert 回写。
- 调 `invalidateDualAccountWhitelistCache()` 等价（脚本进程独立，prod 应用进程靠 5min TTL 自然刷新；上线后可手动重启 app 或等 TTL）。
- 解析后立即 `parseDualAccountWhitelist(JSON)` 自校验（fail-closed），写入后重读断言 3 个 id 全在。

### 4.4 编排器 `migrate-campus.ts` PHASES
- `06m_class_hours`/`08a_classes` 已在 PHASES（重跑即就地 UPDATE）。
- **新增 `06n_dual_account_whitelist` 到 PHASES**（**普通阶段、非平台级**，排在 06_products 之后、06m 之前）。正式纳编排器、避免 06d/06j 那种「手动后置易漏跑」反模式（memory 已点名要改）。
  - **⚠️ 不入 PLATFORM_PHASES**（否则被默认跳过）。普通阶段每次校区迁移都跑一次 06n（幂等重 seed 全局白名单，多跑无害）；dep 06_products 即便被平台跳过，其 idmap 已落库 → dep 满足、06n 不被 block。

---

## 5. 验证矩阵（db-reset 全链重迁，[[reset-remigrate-on-code-change]] 规范）

### 5.1 dev（canonical 验证）
1. 改完 4.0~4.4 → `npm run db:check-drift` 无漂移（无 schema 改动，应天然过）。
2. **db-reset dev + 全链重迁**（migrate-all / migrate-campus 全 15 dept）→ 不依赖增量。
3. 归账正确性断言（新 `verify-dual-account-migration.ts`）：
   - `ClassHour`：命中三桶的 `accountType` 全非空且 = `seasonToAccountType(seasonTag)`；周边/未解析全 NULL；`rootCategoryId` ∈ 三桶。
   - `Class`：全迁移班 `accountType` 非空且与 `season` 一致；落周边树班级数 = 预期。
   - 白名单：`SystemConfig` 含 3 个【历史】root id + 2 个 seed id，`parseDualAccountWhitelist` 通过。
   - 金额/课时守恒：归账前后 `SUM(periodRemains)`、`SUM(tuition)` 不变（只打标记不改值）。
4. **双账户行为端到端**（复用 `plan_dual_account §7` 矩阵，但跑在真实迁移数据上）：
   - 扣课时隔离：正规班只扣正规账户、假期班只扣假期账户、跨账户不串。
   - 选班：`(rootCat,accountType)` 余额 ≥ deduct 才入班。
   - 退费：按期/整单退扣对应账户、理论值正确。
   - **隔离回归（最高优）**：周边体验课 + 任何 `accountType=NULL` 行为 1:1 不变。

### 5.2 prod（⚠️ 已纠正为定向回填，**不**全量重跑——见 §8.4）
> 原「幂等重跑 06m+08a」**作废**：会用旧库快照覆盖 periodRemains 等所有字段、抹掉上线后扣课消耗。改用 `06p_backfill_account_type.ts`（只 set accountType+rootCategoryId 两列）。**且整体被「双账户功能未上 prod」阻塞**（§8.4）。
1. 前置：`deploy.sh prod ssh-deploy` 部署 refactor/dual-account（含 migrate deploy 加 `accountType` 列）。
2. `06p --prod --apply`（pg_dump 门禁自动触发 + 原子单事务，只回填两列）。
3. 跑 `npx tsx scripts/verify-dual-account-migration.ts --prod`（权威 parseSeasonTag 复核，只读）。
4. **搜索重建闸门**（§4.3b）：只改 ClassHour/Class 标记字段、不新增可搜索实体 → 免重建。
5. 重启 app-claude（白名单缓存 5min TTL）+ smoke：只读抽查 1 个真实学生正规/假期账户余额。

---

## 6. 风险与回滚

| 风险 | 缓解 |
|---|---|
| 误伤 `accountType=NULL` 历史/周边行 | gate 严格（仅三桶命中才打标记）；隔离回归测试锁定；只打标记不改金额 |
| 白名单含环境特定 id（dev/prod 不同） | 由迁移按品类名解析 seed（§4.3），`account-type.ts` fail-closed 校验只要求 id 存在为品类 |
| 落周边树的班级被打 accountType | 读路径不命中白名单 → 无副作用；实现期 verify 统计数量再决定是否细化 gate |
| prod 幂等重跑打花 | 单事务原子 + commit 前对账门禁 + pg_dump 快照可整库恢复 |
| 班级 season 与课时 seasonTag 口径漂移 | 两者同源 `parseSeasonTag`（`lib/season.ts` 单一真相）；归账纯函数 `seasonToAccountType` 全仓单实现（§4.0） |

---

## 7. 实现期需现场核实的点 —— ✅ 全部已核实（2026-06-17）
- [x] tsx 能否解析 `../../../src/lib/account-type-constants` import → **可**（06n dry-run 端到端跑通；先例 03_students.ts）。
- [x] `courseId → rootCategoryId` 覆盖全部活跃 ClassHour → **100%**（活跃迁移课时 courseId 为 NULL = 0 / 8739）。
- [x] 落【历史】周边树的班级数 → **0**（08a 无边缘情况）。
- [x] 06n 编排执行 → **普通阶段**（**修正**：曾误入 `PLATFORM_PHASES` 导致默认跳过，Codex stop-review 抓出已移除）；无 idmap、幂等，每次校区迁移重 seed 全局白名单。

---

## 8. 实现 + 验证进度（2026-06-17）

### 8.1 代码改动 ✅ 完成（6 处，无 schema 改动）
- `lib/course-fallback.ts`：+ `DUAL_ACCOUNT_LEGACY_ROOT_NAMES`
- `lib/season.ts`：+ re-export `seasonToAccountType`（应用层单一实现）
- `06m_class_hours.ts`：归账（rootCategoryId 命中三桶才打 accountType）+ 统计行
- `08a_classes.ts`：+ `accountType: seasonToAccountType(season)`
- `06n_dual_account_whitelist.ts`：**新增**白名单 seed（普通阶段，幂等，fail-closed）
- `lib/etl.ts` PLATFORM_PHASES + `migrate-campus.ts` PHASES：纳入 06n

### 8.2 非破坏性验证 ✅（SQL 预演 + 06n dry-run，证据见会话）
- **06n dry-run 全绿**：解析 3 个【历史】品类 → 白名单 2+3=5 项去重 → 断言通过。
- **06m 归账 SQL 预演**（现存 8739 活跃迁移课时）：纳入 regular 5679 + holiday 3050 + 排除周边 10 = 8739 全分类。
- **08a 归账 SQL 预演**（现存 1874 迁移班级）：regular 1238 + holiday 636 = 1874 全分类。
→ 归账逻辑在真实数据上确定性、完整、零未处理。

### 8.3 ✅ 权威验证完成（A1：db-reset dev + 重迁 dept 114，2026-06-17）
- **流程**：dump dev 字典 9671 → `deploy.sh dev db-reset` → reload 字典 → 移开 stale dev idmap → `migrate-campus --dept=114 --apply --include-products`（18 阶段 0 失败）→ DB 层验证 + verify 脚本。
- **Codex 修复落实**：执行计划确认 06_products 平台跳过、**06n ▶ 执行**（不再被默认跳过）。
- **迁移期归账统计**：06m → ClassHour 1948 全归账（正规 1378 / 假期 570 / NULL 0）+ 对账 periodRemains 27266 与旧库一致；08a → 144 班全归账；06n → 白名单 2+3=5。
- **DB 层不变量（全绿）**：白名单含 3 个重生成的【历史】cuid（06n 按名 seed）；隔离风险闸门=0（Codex-high §6.1）；反向一致性=0；ClassHour accountType↔seasonTag 0 不一致；Class accountType↔season 0 不一致。
- **行为抽查**：迁移学生王玉林【历史】英文戏剧 正规 190 池 / 假期 30 池正确分离。
- **可复用 verify**：`scripts/verify-dual-account-migration.ts`（dev/prod 通用）→ dev **11/0 全绿**。
- ⚠️ dev 现为 dept-114-only 双账户态（其他 14 dept + 旧 P6 测试数据已随 A1 重置清除，用户已确认接受）。

### 8.4 prod 上线 —— ⚠️ 被「双账户功能尚未上 prod」阻塞（2026-06-17 实测）

- **机制纠正**：原 plan「幂等重跑 06m+08a」**危险**——其 update 会用旧库快照覆盖 `periodRemains` 等所有字段，抹掉上线后扣课消耗 + 班级运营改动（08a `--force-rerun` 守卫自带此警告）。
- **改用定向回填 `06p_backfill_account_type.ts`**：只 UPDATE `accountType`+`rootCategoryId` 两列 + seed 白名单，原子单事务，余额/运营字段绝不触碰。dev 已证 **≡ 迁移期归账**（清空→06p→verify 恢复 11/0）。
- **🛑 prod 硬阻塞（实测）**：prod 最新 migration 停在 2026-06-15（M2.6 RLS/结算），**双账户 P0 migration `20260617022349_add_dual_account_type` 未部署** → `class_hours.accountType` / `classes.accountType` 列在 prod **不存在**（06p prod dry-run 报 `column ch.accountType does not exist`）。
- **根因**：整个 `refactor/dual-account` 功能分支（schema + 应用代码 services/UI）都还没上 prod；P6 UI「进行中」、P8 prod「待确认」。**数据回填（06p）不能脱离功能本身单独上 prod**——光加列不部署应用代码会造成 DB/代码不一致。
- **正确顺序**（待双账户功能 ready 上 prod 时）：① `deploy.sh prod ssh-deploy` 部署 refactor/dual-account（含 migrate deploy 加列）→ ② `06p --prod --apply`（pg_dump 门禁 + 原子回填 8739 ClassHour + 1874 Class）→ ③ `npx tsx scripts/verify-dual-account-migration.ts --prod` → ④ 重启 app-claude（白名单缓存 5min TTL）+ smoke。
- 本次 prod 连接已做即停（隧道已关、`.env.production.local` 已还原），未对 prod 做任何写入。

### 8.5 prod 从头重迁 + dev 完整镜像（用户拍板 2026-06-18，**取代 8.4 的 06p 增量回填路线**）

**决策背景**：dev 当前脏（校区下拉混入 50 个 seed.ts 测试校区，根因 = db-reset 跑 dev 专用 `seed.ts`）。用户要治本：按既有 SOP「代码改动从头重迁；dev 须 prod 完整镜像」——prod 也从头重置重迁（含七牛云），再把 prod 完整镜像复制到 dev。prod 数据本身是迁移产物，迁移工具已大改（双账户归账烧进 06m/06n/08a），重迁出来的数据**天生带 accountType，无需 06p**。

**既有工具（全部现成，零新写）**：
- `deploy.sh prod ssh-deploy`：本地 build linux/amd64 镜像 → 传 VPS → `migrate deploy`（应用 `20260617022349_add_dual_account_type` 加 accountType/rootCategoryId 列）→ seed-prod.cjs → 健康门禁
- `deploy.sh prod db-reset`：7 步（备份 DB→七牛 dry-run→`migrate reset --skip-seed`→七牛 wipe→Meili 删索引→Redis FLUSHDB→seed-prod.cjs）。三道人工门禁：`YES` / `WIPE-QINIU` / admin 密码(≥8 位)
- `migrate-all.ts --apply --prod`：全量重迁 15 校区（首 dept 自带 pg_dump；双账户归账已烧进迁移）
- `verify-dual-account-migration.ts --prod` + `verify-dual-account-gate.ts`
- `scripts/remirror-dev-from-prod.sh`：prod→dev data-only 完整镜像（备份 dev→dump prod→TRUNCATE dev 全表→载入→校验计数）

**完整顺序**：
- 阶段 0（本地）：① tsc 0 错 + 关键测试绿 → ② 合并 `refactor/dual-account` → `main`（23 commits）
- 阶段 A（prod 上线 + 从头重迁）：
  - A1. `deploy.sh prod ssh-deploy`（部署含双账户 migration 的镜像，让 prod 容器拿到最新 schema/seed/client）
  - A2. `deploy.sh prod db-reset`（`YES` + `WIPE-QINIU` + admin 密码；清 DB/七牛/Meili/Redis + seed-prod 干净骨架）
  - A3. **【用户操作】** prod 系统设置 UI 重新导入各城市学校字典（db-reset 显式清空字典，03_students 命中门禁 minSchoolHits 依赖）
  - A4. `migrate-all.ts --apply --prod`（全量重迁 15 校区 + 双账户归账，首 dept 自带 pg_dump）
  - A5. `verify-dual-account-migration.ts --prod` + gate + 迁移对账
  - A6. 重启 app-claude（白名单缓存 5min TTL）+ smoke
- 阶段 B（dev 完整镜像）：
  - B1. `scripts/remirror-dev-from-prod.sh`（prod→dev data-only 完整镜像）
  - B2. dev verify + **【用户】** 登录验收（校区下拉只剩真实校区 + 双账户 UI 正常）

**需用户拍板/操作的关键点**：
1. **七牛清空影响**：迁移工具不重传文件 → 历史合同 PDF / 作业附件链接将失效（重迁后这些文件不存在，需要时由系统重新生成）。确认接受。
2. **admin 初始密码**：建议 = `.env.test.local` 的 `ADMIN_PASS`（17 位，≥8 满足）→ dev 镜像后手动登录 + 验证脚本 `adminPass()` 一致。
3. **学校字典（A3）**：是 A4 重迁的硬前置依赖，需用户在 prod UI 导入各城市字典（既有做法）。
4. **合并 main + push 时机**：合并方式 + push origin（commit/push 仅在用户明确指令时执行）。

**风险门禁**：A2 prod db-reset 不可逆（DB + 七牛），步骤 1 自带 pg_dump → `/opt/ems/backups/`；A4 migrate-all 首 dept 自带 pg_dump；B1 remirror 先备份 dev → `/tmp/dev-backup-*.sql.gz`。全程「先备份后破坏」。

### 8.5 执行结果 ✅（2026-06-18 完成，docs/prod-remigration-and-dev-mirror-runbook.md 全程对照）

- **阶段 0**：tsc 0 错 + `refactor/dual-account`→`main`（merge `617d720`）+ push origin。
- **A1** ssh-deploy：migration `20260617022349_add_dual_account_type` apply + 5 容器 healthy。
- **A2** db-reset：DB + 七牛（本就 0 对象，印证迁移不传文件）+ Meili（10 索引）+ Redis 清空 + seed-prod 骨架；备份 `ems-before-reset-20260618-063157.sql.gz`（23M）。
- **A3**〔用户〕导入字典 9671 条（西安3644/武汉3166/东莞1024/中山912/珠海715/榆林129/神木81）。
- **A4** 全量重迁 **15/15 校区全绿**。⚠️ **踩坑**：首次 `04_marketing` FK 违反（`follow_ups_createdById_fkey`），根因 = 清 idmap 漏了 `*.prod.d*.json`（带 dept 后缀），`loadGlobalMap` 合并旧分片命中已清空 newId（lessons #316）；移走 169 个残留后重跑全绿。珠海命中 765 > 740 门禁（之前担心解除）。
- **A5** verify 12/0 + gate 通过：ClassHour 正规 17951 / 假期 10422、Class 1809（**与 dev 完全一致**）。
- **A6** 重启 app-claude healthy（刷白名单缓存）。
- **B1** `remirror-dev-from-prod` 成功：dev = prod 完整 data-only 镜像（orders 21588 / order_items 36917 / classes 1875 等）。
- **B2** dev verify 12/0 + **dev 校区 = 15 真实 / 0 seed 测试校区**（50 个 campus_1~50 测试校区彻底消失 → 用户最初问题解决）。
- **待用户**：登录 dev（admin / A2 设的密码）+ prod 最终肉眼验收。
