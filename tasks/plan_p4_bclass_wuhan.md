# P4 B 类业务数据准备 — 武汉中南 122（规划，2026-05-29）

> 目标：为编排器一键实跑 122 准备两项「工具无法自动生成、需校区特定决策」的 B 类数据。
> 原则保留：旧库只读 / prod 写需授权 / ~~班级排课考勤不迁~~（Phase 8 已补迁）/ 代码改动先获批。

## 一、只读探查结论（证据）

| 项 | 武汉中南 122 | 珠海 114（对照） |
|---|---|---|
| 学生总数 | **823** | 1081 |
| 有学校名学生 | **823（100%）** | ~749 命中 |
| 学校脏名形态 | **CamelCase 全拼**为主（`WuHanShiWuChangQuWuHanXiaoXue`）+ 少量中文 + 噪声 ZW/QS | 大写首字母缩写（ZHZFSYXX） |
| distinct 脏名 | nursery 45 / primary 111 / middle 3 / high 0（去噪 ~150） | — |
| 目标库 SchoolDict | **武汉 = 0 条**（仅珠海 710 条） | 珠海 710 |
| CourseSku 租户字段 | 有 `organizationId`（可加盟隔离） | — |
| Course / SchoolDict | 平台级共享（无 organizationId） | — |

## 二、暴露的工程缺口（P1 参数化未覆盖 B 类路径）

1. **`03b_build_school_alias.ts` 硬编码** `DEPT=114` / `city="珠海"` → 无法为武汉生成别名草稿。
2. **`03_students.ts` 硬编码** `MIN_SCHOOL_HITS=740`（珠海基线）+ 单一 `school_alias_reviewed.csv` → 武汉会误触退化门禁回滚 / 读错复核文件。
3. **鸡生蛋**：`03b` 是「脏名 → 已存在的 SchoolDict」匹配器；武汉无字典 → 必须先建武汉 SchoolDict 才能跑 03b。

## 三、决策点（需用户拍板）

### 决策 A：武汉学校字典构建路线
- **A1（推荐）半自动**：新增字典草稿生成器，把 122 distinct 脏名 CamelCase→可读拼音+频次导出 CSV → 补规范中文名/学段/区 → 导入 SchoolDict(武汉) → 参数化后的 03b 生成别名复核表 → 复核 → 迁移。**完整保留校英功能**。
- **A2 纯人工**：用系统现成「学校字典导入」UI 手录武汉学校，我只做 03b/03_students 参数化。
- **A3 最省（跳过学校映射）**：武汉学生 `campusSchoolId` 全 null，校英武汉暂不可用；仅参数化阈值验证端到端机制。契合「方法重于数据」。

### 决策 B：产品目录归属
- **B0（前置）**：先只读探查旧库 122 的商品/SPU/课程，再定。
- **B1 复用珠海 HQ 目录**（`organizationId=null` 平台共享）：武汉直接卖现有课程。
- **B2 加盟专属 SKU**（`organizationId=WHZN`）：武汉建独立产品，验证 SKU 租户隔离。

## 四、必做代码改动（无论 A/B 选项，获批后执行）
- `03b`：`--dept` 参数化 + city 取自 campus-config。
- `03_students`：`MIN_SCHOOL_HITS` 改 config 驱动（或按命中比例）+ reviewed 文件按 dept 后缀（`school_alias_reviewed.d122.csv`）。
- `campus-config.ts`：补武汉所需字段（如命中阈值/reviewed 文件名）。

## 五、决策落定（2026-05-30）
- **决策 A = A2**：用户先用系统 UI 导入武昌区字典 **178 校**（幼106/小48/初24），后（2026-05-30）补全量 **1875 校** + 33 所缺失校 = **1908 校**（幼827/小742/初339，落 **prod**），我做参数化 + 别名复核 + prod→dev 镜像。
- **决策 B = B1（自动）**：B0 只读探查证明旧库 `product_spu/sku` **无 dept 字段=平台全局**，`06_products` 迁全量目录；122 的 439 单仅引用 **19 SPU 且 19/19 全在全局目录**（英文戏剧 春夏秋寒 + 定金/补差价，与珠海同套）→ **复用现有平台目录，零新增产品工作**。

## 六、已完成（B 类准备交付）
1. **参数化代码**（A2 授权）：
   - `03b_build_school_alias.ts`：`--dept` + city 取自 config + 输出 `.d<dept>` 后缀 + 无字典 fail-fast。
   - `03_students.ts`：reviewed 文件按 dept 后缀（`school_alias_reviewed.d122.csv`）+ `MIN_SCHOOL_HITS` 改 `campus-config.minSchoolHits` + RLS 断言用 distinct 目标数（修 dedup 脆弱性）+ 文案去硬编码「斗门珠峰」。
   - `campus-config.ts`：新增 `minSchoolHits` 字段（114=740 / 122=300）。
   - `migrate-campus.ts`：两条 B 类 prep 说明更新为准确事实。
2. **武汉字典镜像 prod→dev**：178 条（供 dev 验证；纯新增）。
3. **武汉别名复核表** `school_alias_reviewed.d122.csv`：**126 条**已确认映射（Claude 复核 + 用户终审）。剔除草稿 `cn_contains` 因 core("武汉小学")="武汉" 退化的误配 + 过泛短词（南湖/光谷/省机关）。
4. **dev dry-run 验证全绿**：reviewed 126 条全命中字典 + RLS 822/822 + **学校命中 627/823（76.2%）**。

## 六之二、全量字典迭代（2026-05-30 完成）
1. **psql.sh 包装器**：新增 `lib/psql.sh`（SQL 经 stdin 喂 `psql -f -`，远端命令固定常量），规避 tool-call 解析失败；prod 密码远端 `.env.production.local` 加载。
2. **命中率三级跃迁**：武昌178字典 38映射 = **363/823(44%)** → 全量1875字典 85映射 = **460/823(56%)** → +8条「字典已有」映射 = **472/823(57%)** → 用户导入33缺失校+33映射 = **627/823(76%)**。
3. **33 所缺失校**：从草稿 NONE_REVIEW 提取脏名 → 转译规范名（拼音歧义用户终审，2处更正：杨春湖实验学校/洪山区东原湖光里幼儿园）→ 写入 `武汉市学校字典.xlsx`（幼765/小741）→ 用户 UI 导入 prod → `psql.sh` 镜像 prod→dev → 补 reviewed 映射。
4. **门禁上调**：`campus-config.minSchoolHits` 300 → **420**（627 实测后留余量）。
5. **9 个数字工件**：`_sql/`（count/gen/find 等 SQL）、`_data/wuhan_missing_schools_to_add.csv`（待补录清单 + SKIP 段）、`武汉市学校字典.xlsx.bak.*`（原文件备份）。

## 七、已知限制 / 待用户决定
- **字典覆盖已解决**：全量 1875 + 33 缺失校导入后命中 627/823（76.2%）。剩余 169 未命中中 **145 为 ZW/QS 噪声占位**（旧库无意义填充，应保持 null）+ 27 无学校字段，实际可命中学生已基本全覆盖（627/651≈96%）。
- **草稿 cn_contains bug**（core 退化成城市名）：当前靠人工复核兜底；如要让 03b 草稿对未来城市更干净，需改 `core()` 不退化到城市名（独立小改，未做，待批）。
- **dev 已建武汉 org/校区**（01 apply 落 `_idmap/01_org_campus.dev.d122.json`）：P4 dev 全链验证可直接复用（01 幂等）。

## 八、P4 实跑
- [x] **dev apply 全链验证 122 ✅（2026-05-30，10 阶段全绿）**
  - 01_org_campus / 02_users / 03_students(822学生,627命中) / 04_marketing / 05_referrals / 06_products / 06c_classrooms(4教室) / 05_orders(439单,838项,14合同) / 06_payments(439支付,10定金,¥3327) / 06m_class_hours(986账户,剩余课时9714对账一致)
  - 全部 RLS 可见性断言 + 对账门禁通过。
  - **过程修复 2 个产品化迁移工具 bug（均为 dept≠114 加盟校区首次暴露，114 模板掩盖）**：
    ① `04_marketing.ts` Lead RLS 断言期望值用 `leadIds.length`（含 dedup 重复）→ 改 `new Set(leadIds).size`（与 03_students distinctTargets 同款）。根因：学生 dedup 致 2 旧 lead 经 studentId@unique upsert 合并成 1。
    ② idmap 平台级后缀不一致：`06_products` 平台级存无后缀，下游 `loadFrom` 用校区后缀 `.d122` 找不到 → etl.ts 加 `PLATFORM_PHASES` 集合，`loadFrom` + 编排器 `idmapExists` 对平台级阶段统一无后缀。114 后缀=""恰好掩盖此 bug。
- [x] **prod 实跑 ✅（2026-05-30，10 阶段全绿，pg_dump 兜底）**
  - 数据与 dev 一致：822 学生（命中 627/823）/ 822 线索 / 439 单 838 项 14 合同 / 439 支付 10 定金 ¥3327 / 986 课时账户（剩余 9714 对账一致）。
  - 全部 RLS 断言 + 对账门禁通过；pg_dump 整库快照 `premig_01_org_campus_d122_2026-05-30_155557.sql.gz`（975K，VPS /opt/ems/backups）。
  - **prod 连接方式**：本地 `ssh -f -N -L 15432:127.0.0.1:21432`（prod PG 仅监听 VPS 127.0.0.1:21432）→ `PROD_DIRECT_URL`（superuser 凭证从 .env.production.local，密码 URL 编码不打印）；旧库 LEGACY_DB_* 由 etl.ts `config({path:".env.development.local"})` 加载；pg_dump 走另一条 ssh 在 VPS docker exec。
  - **踩坑**：① 隧道端口残留占用（ipv6 bind 失败但 ipv4 可用）② 内联 `. .env.production.local` 相对路径在 disable-sandbox 上下文失效 → 改写成脚本 `/tmp/run_prod_migrate.sh` 用绝对路径 source（与「复杂逻辑写文件」经验一致）。

## 九、M2.6 加盟 RLS 多租户隔离验证（达成）
武汉中南 122（franchise=1, org=WHZN）prod 全量数据落库 + 全程 RLS 可见性断言通过 = 应用层 withOrgScope + DB 层 RLS 双隔离在**真实加盟校区数据**上验证成功。org_count 由 1 → 2，多租户隔离从"单租户理论"变"双租户实证"。

## 十、产品目录回滚事件闭环 + 武汉数据完整性验证（2026-05-30）

**事件**：122 全链 prod apply（15:55）重跑了**平台级** `06_products`（它是 `05_orders` 依赖，任何校区跑全链都会触发），旧版 update 无差别写回 `status`，把当天上午 06d/06j 对珠海平台目录的归档抹掉——226 个 SKU + 英文戏剧/其他课程等复活上架（lessons #217）。

**已闭环（均针对平台级共享目录，武汉作为 B1 复用方一并受益）**：
- **数据回滚**：重跑改后 06d（342 SKU→status=0）+ 06j（4 门有订单旧课→status=0，30 门零订单课首次跑已软删），pg_dump 兜底。
- **防复发**：`06_products.ts` 引入【运营态字段】vs【迁移数据字段】二分法——status/sort/deletedAt/organizationId 等仅 CREATE 初始化、重跑 UPDATE 永不写；merge_group 用 `createdThisRunGroups` 区分本次新建组（OR 聚合 status）vs 历史遗留组（护运营态）。dev 端到端验证重跑不再翻。
- **整洁化**：新建 `06k_normalize_softdeleted_status.ts`，把 24 门软删课被重跑残留的 status=1 归 0（语义 `deletedAt IS NOT NULL ⇒ status=0`，存活课零触碰）。

**武汉业务数据完整性验证（`_sql/verify_wuhan_business_intact.sql`，prod 只读）**：
- orders=439 / payments=439 / class_hours=986，与第八节实跑记录**精确一致**。
- order_items=736、order_item_periods=736，courseId 指针 **736/736 全部可解析到 courses**（06_products 重跑只改课程/SKU 字段，从不触碰订单/课时）。
- 注：plan 早期写的「838 项」是**源旧库订单项数**，迁移按 lessons #214「跳过项分类归因」合理跳过 102 项，736 为正确迁入数，与本事件无关。

**结论**：产品事件对武汉 122 **零损伤**，武汉侧无需任何额外回滚/修复步骤。`06d/06j/06k` 是平台级一次性运维，不在编排器 `--dept` 校区阶段内。

## 十一、武汉 122 剩余待办（全局性、非武汉特有，均不紧急）
- **学生 `memberUserId` 全 null**：家长表尚未迁移，小程序家长端未关联；**所有校区**待回填，非武汉独有（最具业务价值的后续）。
- **`03b` 草稿 `cn_contains` 退化 bug**：独立小改、待批；仅影响未来新城市草稿，不影响已迁武汉数据。
- ~~**班级/排课/考勤不迁**（当时铁律）~~ → **已被 Phase 8（2026-06）推翻补迁**（武汉中南 dept=122 教务层已 prod 上线，见 plan_p8_teaching.md）。课时余额仍由 06m 作期初。
- **优惠政策 UI 配置**：平台级，见 plan_product_remigration §10。
