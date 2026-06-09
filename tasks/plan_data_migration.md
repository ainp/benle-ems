# 旧数据迁移方案（迁移驱动开发）— plan_data_migration

> 创建：2026-05-28　负责人：Staff Engineer（DBA + Backend Architect 双视角）
> 状态：**Phase 0 探查已完成（只读），待用户确认「迁哪个直营校区」+「学校名录来源」后进入 Phase 1**
>
> ⚠️ **本文档定格于「单校区 114 纵切片」的施工期**（§5 Phase 5/6/7 勾选状态停留在 114 当时口径）。
> 第一轮已扩迁到 **6 租户 / 15 校区**（订单/支付/课时已全自动化；**教务层班级/排课/考勤 Phase 8（2026-06）已补迁全 15 校区 prod**，见 plan_p8_teaching.md）。
> **第一轮总结 + 未来真正迁移 playbook 见 `tasks/migration_round1_retrospective.md`**；
> 本文档保留作「旧库结构 + 字段映射 + 安全机制 §4」的权威参考。

---

## 0. 背景与核心理念

系统是在旧系统（芋道源码 yudao / ruoyi-vue-pro，MySQL 多租户 Java 框架）基础上重构的，功能已基本完成，**生产库已清空**。

用户的真实诉求不是"一次把数据搬完"，而是 **迁移驱动开发（Migration-Driven Development）**：
> 用真实历史数据灌进新系统，逐层暴露「数据结构不匹配 / 功能缺口」，反过来驱动把新系统功能补完整。迁移本身是手段，"找到迁移方法 + 完善功能"才是目的。

因此本方案的节奏是 **一次一个纵切片（vertical slice）**：跑通一层 → 验证 → 发现缺口 → 补功能 → 再下一层。不追求一口气全表迁完。

---

## 1. 已敲定的决策（用户 2026-05-28 确认）

| 维度 | 决定 | 影响 |
|---|---|---|
| 数据源 | **有 MySQL 全量 dump / 可直连** | 走完整 ETL，字段全、关系全 |
| 首批范围 | **先只迁 1 个直营校区 →「斗门珠峰(dept 114)」** | 1087 学生/1951 订单/143 班级，规模适中数据齐全，项目历来 smoke 测试校区 |
| 学校字典 | **用户提供规范 Excel（权威源）** | `珠海市学校字典v0.1.xlsx`（707 所：幼儿园 432/小学 187/初中 88，覆盖珠海 6 区划）。3 sheet=level，列「城市/学校名称/所属区划/学校地址」直接映射 `SchoolDict(city/name/district/address)`。旧库脏学校名（拼音缩写如 `ZHZFSYXX`/全拼/中文简称/垃圾占位混杂，斗门珠峰仅 ~94 distinct 且头部集中）→ 建**人工别名表 `school_alias_map.csv`** 映射到规范字典，未命中留 `campusSchoolId=null` 不阻塞。九年一贯制学校按旧库所在字段定 level。|
| 首跑环境 | **直接对 prod（带强制 pg_dump 备份）** | 用户复确认。脚本设计支持 dev/prod 切换，但首跑直 prod，§4 安全门禁全部强制开启 |

---

## 2. 现状盘点

### 2.1 旧系统（源）—— Phase 0 探查实测（2026-05-28，只读 258 张表）
- **深度定制的芋道**：业务模块表名**非芋道默认**。主订单是 `trade_order`（不是 `pay_order`），学生 `student_info`/`student_detail`，课时 `student_class_hour`/`student_class_hour_adjust`，线索 `marketing_leads`，班级 `classes_info`/`classes_student`，考勤 `classes_attendance`，作业 `classes_homework`。→ **半成品 01_system.ts~10_finance.ts 的芋道默认表名臆测全部作废**。
- **数据特征（逐项实测）**：
  - 时间：业务表用 **MySQL `datetime`**（非毫秒时间戳），可 `new Date()` 直用；课时表有 `season_tag`/`season_year`/`course_id`/`root_category_id` 直接对应新系统季节性课程体系。
  - 软删：`deleted` 为 **`bit(1)`**（用 `deletedToDeletedAt` + `WHERE deleted=0` 过滤）。
  - **⚠️ 金额单位逐表不同（致命，必须逐表核实）**：`trade_order.*_price` 注释明确「**单位：分**」（已是分，用 `fenDirect` 不能再 ×100）；`student_class_hour.tuition`/`unit_price` 是 `decimal(8,2)`（**元**，用 `yuanToFen`）。**原 plan「金额一律元」假设错误**。
  - 密码：`system_users.password` 抽样全为 **`$2a$`** BCrypt（admin 是 `$2a$04$`、其余 `$2a$10$`），与 `bcryptjs` 兼容，**原样迁移**。共 384 用户。
- **租户**：`system_tenant` 仅 3 条——`id=1 本乐戏剧`（真实，全部运营校区 tenant_id=1）、`121 小租户`/`122 测试租户`（测试）。
- **✅ 直营/加盟有权威字段**：`system_dept.franchise`（tinyint，加盟校区）—— 斗门珠峰(114) `franchise=0`=直营。**修正之前「无 direct/franchise 字段」的误判**。dept 还有 `phone/location/address/company_name/representative/seal_img/market_type/leader_user_id` 等校区合同字段，可直接映射 Campus。`status`：0=正常 1=停用（**与新系统 1=启用 反转**）。

### 2.2bis 校区清单与数据量（Phase 0 实测，`system_dept` parent=100 tenant=1）

| dept_id | 校区 | 学生 | 订单 | 课时 | 线索 | 班级 | 片区/性质 |
|---|---|---|---|---|---|---|---|
| 113 | 斗门井岸 | 5296 | 5342 | 10577 | 5232 | 543 | 珠海·直营（最大）|
| 117 | 湾仔沙 | 3670 | 1519 | 1912 | 3658 | 106 | 珠海·直营 |
| 115 | 中珠 | 2183 | 2296 | 2572 | 2175 | 163 | 珠海·直营 |
| 119 | 印象城旗舰 | 2021 | 1632 | 1367 | 2016 | 131 | 珠海·直营 |
| 116 | 吉大 | 1894 | 2793 | 2956 | 1886 | 176 | 珠海·直营 |
| 118 | 体育中心 | 1878 | 1422 | 1714 | 1876 | 133 | 珠海·直营 |
| **114** | **斗门珠峰** | **1087** | **1951** | **1957** | **1081** | **143** | **珠海·直营（项目历来 smoke 测试校区）**|
| 120 | 东莞 | 1827 | 1516 | 1860 | 1818 | 144 | 东莞·待定 |
| 121 | 南朗 | 1383 | 1719 | 2151 | 1383 | 136 | 珠海·直营 |
| 127 | 东莞星河城 | 148 | 131 | 62 | 148 | 9 | 东莞·待定 |
| 122 | 武汉中南 | 815 | 439 | 986 | 815 | 78 | 外省·疑似加盟 |
| 123 | 西安曲江 | 536 | 154 | 134 | 536 | 16 | 外省·疑似加盟 |
| 126 | 榆林高新 | 320 | 207 | 562 | 320 | 45 | 外省·疑似加盟 |
| 124 | 神木黄庄 | 119 | 154 | 160 | 119 | 17 | 外省·疑似加盟 |
| 125 | 神木新村 | 100 | 84 | 74 | 100 | 6 | 外省·疑似加盟 |

> 测试校区 101/102/112 不迁。

### 2.1 旧系统（源）

### 2.2 新系统（目标）
- Next.js 15 + Prisma 6 + PG 16，80+ model。
- **多租户加盟体系**：`Organization`(direct/franchisee) → `Campus` → 业务数据，`orgId` 贯穿 + RLS 行级隔离。
- 密码 `bcryptjs` cost 12 —— **与芋道 BCrypt 兼容，可原样迁移**。
- 写库须走 `DIRECT_URL`（superuser，绕 RLS）。

### 2.3 已有迁移资产
- ✅ `scripts/migrate-legacy/utils.ts`：金额/时间转换、批处理、ID 映射、deleted 转换、调整类型 7→4 映射——**基础设施可复用**，且已更新为走 `DIRECT_URL`。
- ❌ `01_system.ts ~ 10_finance.ts`：**2 月底半成品草稿，含伪代码占位**（`where:{name:{contains:""}}`、`findFirst({where:{}})`），且**无 Organization/orgId 概念**（写于加盟改造前）。→ **不可直接用，需按本方案重写**。
- `scripts/01~16_*.js`：旧系统 API 探测脚本（逆向期产物），保留作业务语义参考。

---

## 3. 多租户归属策略（关键）

先迁 1 个直营校区，组织骨架最小化：
- 建 1 个 `Organization`：`code=HQ`、`type=direct`、`name=本乐戏剧教育（总部）`、`dataOwnership=shared`。
- 旧 `system_dept` 中选定的那个直营校区 → 1 个 `Campus`，`organizationId=HQ`。
- 该校区下所有业务数据（user/student/lead/order/...）均归属此 campus + 通过 campus 间接归属 HQ org。
- **RLS 上下文**：迁移脚本用 `DIRECT_URL` superuser 绕过 RLS 直接写；写入的行 orgId/campusId 字段必须显式正确填充，保证后续 ems_app 运行时可见。

**校区归属字段（Phase 0 实测，各表不一致，迁移时按表取）：**
- 学生：`student_student_dept`（**多对多** id/dept_id/student_id，23373 条）—— 一个学生可挂多校区，迁移时按目标 dept 过滤 student_id 集合。
- 订单：`trade_order.dept_id`（nullable）。
- 课时：`student_class_hour.dept_id`。
- 线索：`marketing_leads.campus_id`（**字段名是 campus_id 不是 dept_id**）。
- 班级：`classes_info.dept_id`。
- 用户：`system_users.dept_id`（指向部门，101 子树是总部职能部门：研发/市场/测试/财务/运维）。
- → **迁移以「选定 dept_id」为根，沿这些字段过滤出该校区的数据子集**。跨校区学生（student_student_dept 多挂）需决策：仅迁主属本校区者，还是连带迁出。

---

## 4. 安全机制（因「直接对 prod」必须做）

> ⚠️ Codex stop-time review 指出：直接对 prod 写入存在生产级安全缺陷。以下为修订后的强制规约，**每一条都是写 prod 前的硬门禁**。

### 4.1 写 prod 前强制备份（硬门禁，最高优先级）
- **每次 `--apply` 写 prod 前，必须先 `pg_dump` 整库快照**（落到 VPS 本地 + 标注 phase/时间戳），脚本启动时检测「本次 phase 是否已有当日备份」，无则拒绝执行。
- **理由**：全局表 `Organization` / `SchoolDict` / `Dictionary` / `Role` **不带 campusId**，无法靠「按 campusId 清理」回滚。一旦脚本 bug 把这些表写花，只有整库快照能干净复原。
- 回滚分两级：① 业务表按 `campusId` 定向删除；② 全局表 / 写花场景 → 从 pg_dump 快照恢复。

### 4.2 dry-run 默认 + 单事务原子写入
- 所有脚本默认只读旧库 + 打印「将写入 N 条 / 字段映射样例 / 命中的旧 ID」，`--apply` 才真正写。
- 每个 phase 的写入**包在单个 `prisma.$transaction` 里**，任一行失败整体回滚——杜绝"写一半的脏状态"。

### 4.3 写入后必须验证不变量（关键，按表类型分流）
- 迁移用 `DIRECT_URL`（superuser，`rolbypassrls=true`）写入，**绕过 RLS** → `orgId`/`campusId` 即使填错也不会报错，必须 **commit 前内联校验**（在事务 fn 最后一步，失败 throw → 整事务回滚，脏数据当场撤销不落 prod）。`lib/etl.ts:assertVisibleInTx`。
- **⚠️⚠️ 反直觉发现（2026-05-29 负向测试实证）**：`organizations` / `campuses` 是**租户根/骨架表，不受 RLS**（错误 org 上下文也可见，否则切 org 就看不到校区列表）。**对它们做 RLS 可见性校验是空校验**，挡不住写错 → 之前 verify 的「RLS 可见」是**误导性绿**。
  - **业务表**（Phase 3+ 学生/订单/课时等 11 张受 RLS 表）：用 `assertVisibleInTx`（RLS 视角 count，错 org→0→回滚）。
  - **骨架表**（org/campus）：改用「**唯一性 + 归属**」断言——commit 前 `count(name+orgId+deletedAt=null)==1` 防重复 + 重读 `campus.organizationId==org.id` 验归属。

### 4.3b 迁移收尾必跑：重建全局搜索索引（硬门禁）
- **根因（2026-06-05 诊断）**：迁移走 `DIRECT_URL` 直写，**从不触发 service 层 `upsertXxxDoc` 增量同步** → 新导入的学生/订单/线索/合同/对账/用户**不进 Meilisearch**，全局搜索（⌘K）查不到（实证：吕金鉴等迁移用户搜不到）。
- **每次对 prod `--apply` 写完后，必须以 super_admin 触发一次全量重建**（跨所有 Organization）：
  - `POST /api/admin/search/init`（withAuth 注入 bypass + 路由内 `runWithRlsBypass`），或 `/admin/jobs → search-reindex → 手动触发`（handler 已包 bypass）。
  - 脚本：`BASE=https://ems.ben-le.cn ADMIN_USER=... ADMIN_PASS=... node scripts/reindex-search.mjs`。
- **验证**：重建后 10 索引 doc 数应 == DB 真实行数（口径见 `scripts/migrate-legacy/_sql/audit_search_counts.sql`）。
- ⚠️ 切勿用受限用户触发同步：单 org 上下文会让 syncAll 只看到自己 org → 索引被污染成单 org 快照。

### 4.4 凭证与敏感数据处置
- `DIRECT_URL`（含 superuser 密码）、`LEGACY_DB_*` **一律从 `.env.production.local`（sops 加密）/ env 读取**，绝不硬编码、绝不写进命令行参数（避免落 shell history）。
- dump 文件、ETL 中间 JSON、`_idmap/` 含 PII（手机号）+ 密码 hash：
  - 已加入 `.gitignore`：`scripts/migrate-legacy/_data/` + `_idmap/` + `scripts/migrate-legacy/**/*.sql` + 全局 `*.sql.gz` / `*.dump` ✅
  - **⚠️ 不可用全局 `*.sql`**（Codex 2026-05-29 抓到）：会静默忽略 `prisma/migrations/**/migration.sql`，未来新迁移 `git add` 抓不到 → schema 漂移/部署失败（lessons #139/#140）。现已收窄到迁移脚本目录；`.sql.gz`/`.dump` 是 dump 专用后缀 prisma 不产生，保留全局安全。
  - 迁移完成后**焚毁**：删 dump、删本地临时 MySQL 容器与 volume、清 `_data/`。
  - 临时 MySQL 容器仅监听 `127.0.0.1`，不暴露公网。

### 4.5 幂等与验证（三层防重）
- **第 1 层 idmap**：`_idmap/<phase>.<target>.json` 持久化「旧 ID→新 ID」，**按 target 隔离**（dev/prod 新 id 不同，共用会串库），写入前先查映射命中则 update。
- **第 2 层 DB 自然键兜底**：idmap 文件**丢失**时（删除/换机），用 DB 自然键（如 campus 的 `name+organizationId+city+district`）findFirst 命中则复用，**防止向 prod 重复插入**。仅靠 idmap JSON 做幂等锚是脆弱的。
- **第 3 层 commit 前唯一性断言**：写完在事务内 `count` 断言目标恰好 1 条，多了即 throw 回滚（兜住前两层都漏的并发/bug）。
- 每 phase 配 `verify-migrate-*.mjs`：断言行数 / 外键关系完整 / 金额口径（元→分无精度丢失）/ 唯一约束无冲突。

### 4.6 强烈建议（用户已选直接 prod，此为额外护栏）
- 即便首跑对 prod，建议 **Phase 0/1 先在 dev 库完整 dry-run + apply 跑一遍**验证脚本正确性，再对 prod 执行同一套脚本。dev 可随意 reset，是最便宜的纠错场。
- ⚠️ 实测 **dev 库非空**（Organization=6 / Campus=55 / SchoolDict=710 测试数据），dev apply 会撞既有数据，验证时需用专属 org code（如 `HQ_MIGTEST`）隔离，或接受 dev 仅做 dry-run 逻辑验证。

### 4.7 prod 连接方案（SSH 隧道，零基础设施改动）
- prod PG 映射 `127.0.0.1:21432:5432`（VPS 环回，不对公网）。本地经 SSH 端口转发直达：
  ```
  ssh -N -L 15432:127.0.0.1:21432 deploy@ems.ben-le.cn
  DIRECT_URL=postgresql://<POSTGRES_USER>:<POSTGRES_PASSWORD>@127.0.0.1:15432/<POSTGRES_DB>?schema=public
  ```
- 旧库（阿里云深圳 RDS）本地已验证可直连；迁移脚本**本地跑**：一头连旧库 RDS、一头经隧道连 prod PG。
- prod superuser 凭证：`./deploy.sh prod decrypt` 解密 `.env.production.local.enc`（age key 在 `~/.config/sops/age/keys.txt`）拿 `POSTGRES_USER/PASSWORD/DB`，**绝不落 shell history / git**。
- §4.1 pg_dump 备份：在 VPS 上 `ssh deploy@... docker exec postgres-claude pg_dump`（落 VPS 本地，免传输）。

### 4.8 当前环境状态实测（2026-05-28）
- **学校字典已由用户通过系统 UI 导入**（系统设置→字典管理→学校字典→导入），截图显示 **885 条 = 珠海 + 武汉武昌区两地**（推断在 prod）。**dev 实测仅 710 条**（旧版仅珠海）→ dev/prod 学校字典不一致。**Phase 1b seed SchoolDict 取消**（用户 UI 已完成）。
- ⚠️ **用户导入武汉字典 = 强信号**：首批范围可能从「仅斗门珠峰」**扩为「斗门珠峰(直营) + 武汉中南(加盟122)」各一个**，验证直营/加盟两条多租户路径。待用户确认（见 §1）。
- 原则确认：**能用系统 UI 批量导入的（如 SchoolDict）就用 UI，海量业务数据 + 关系根（组织/校区/学生/订单/课时）才上脚本**。
- **（2026-06-04 复核重申·否决「字典 seed/CSV 化」提议）**：曾有过时 plan（`~/.claude/plans/memoized-scribbling-floyd.md`，写于 prod「10 校区 5882 字典待推倒」的旧快照期，实际推倒重迁早已完成、现 prod 为干净 4 校区 + 715 珠海字典）提议把 prod 字典导出成版本化 CSV + 新建 `import-school-dicts.ts` 作「可复现权威源」——**否决**。理由：① 字典是**配置数据**，UI（系统设置→学校字典→Excel 导入，服务端归一化 city）是给管理员的正经维护入口、且已是**唯一权威单源**（`migrate-campus.ts:46` 注释「禁脚本/CSV 旁路」、本会话二轮决策①）；② 再引入 CSV+import 会制造**双真相源漂移**——UI 改了字典而 CSV 没同步，下次跑 import 反把 UI 新数据覆盖回旧快照，比「不可复现」更危险；③ 字典的**灾备/重建**靠整库 `pg_dump` 快照（db-reset 步骤 1 内置）即可恢复，无需业务级 seed。**结论：字典维护唯一入口 = UI；不 seed 化、不留 CSV 旁路。**（详见 lessons #242）

---

## 5. 纵切片路线图（依赖顺序）

> 每个 Phase 动手前，**先探查旧库该表真实结构**再写字段映射（杜绝 01_system.ts 臆测式伪代码）。

### Phase 0 — ETL 基础设施 + 旧库探查（只读，零写入）
- [x] `.gitignore` 排除 dump / ETL 中间产物（§4.4）✅ 2026-05-28
- [x] 装 `mysql2`（devDependencies）✅
- [x] 直连只读镜像库（用户提供阿里云 RDS 只读账号，无需本地 MySQL 容器）✅
- [x] 探查：`system_dept` 全部校区 + 各业务表行数 + 关键表字段结构 + 密码 hash 抽样（全 `$2a$`）✅ 见 §2.1/§2.2bis
  - 脚本：`00_explore.ts`（全表+dept+tenant+密码）、`00b_explore_campus.ts`（DESCRIBE+学生分布）、`00c_explore_volume.ts`（订单/课时/线索/班级分布）
- [x] ETL 框架 `lib/etl.ts`：dry-run默认/--apply/--prod 切换 + `IdMapStore`(_idmap/) + 单事务(runInTx dry-run回滚) + 日志 ✅
- [x] §4 安全门禁全部落地到 `lib/etl.ts`：`ensureProdBackup`(prod+apply 强制 ssh docker pg_dump §4.1) + `assertRlsVisible`(切 ems_app 视角 §4.3) + prod 凭证从 `PROD_DIRECT_URL` env 读不落 history(§4.4/4.7) ✅
- [x] 产出《旧库结构与规模报告》→ 已并入本文档 §2.1 / §2.2bis / §3 ✅

### Phase 1 — 字典与组织骨架
- [x] ~~**1a/1b** seed SchoolDict~~ → **用户已通过系统 UI 导入 prod**（885 条 = 珠海 + 武汉武昌区）✅ 2026-05-28
- [x] **1c/1d** `01_org_campus.ts` 建 HQ Organization + 迁斗门珠峰(114)→Campus + 写 idmap；**✅ prod apply 已完成 2026-05-29**：
  - pg_dump 备份门禁触发 → `/opt/ems/backups/premig_01_org_campus_2026-05-29_*.sql.gz`
  - `verify-migrate-phase1-org-campus.mjs --prod` **13/13 全绿**（唯一性 + 归属 + 字段）
  - idmap 文件按 target 隔离：`_idmap/01_org_campus.prod.json`（dev/prod 新 id 不同必须分文件，否则跨环境串库）
  - 踩坑：sops 解密 dotenv 必须 `--input-type dotenv --output-type dotenv`（否则按 JSON 撞 `#` 注释失败，凭证变空）；隧道用 `ssh -f -N -o ExitOnForwardFailure=yes`（-f 转发就绪后才返回）
- [x] **Codex stop-time 加固（2026-05-29）**：两处真实缺陷修复
  - 幂等脆弱：原仅靠本地 idmap JSON 做锚，文件丢失会向 prod 重复插入 → 加 §4.5 三层防重（idmap → DB 自然键兜底 → commit 前唯一性断言）
  - 安全校验死代码：`assertVisibleInTx` 定义却没接入 01；接入后**负向测试发现 campuses 不受 RLS**（空校验）→ 骨架表改用唯一性+归属断言（§4.3），RLS 校验留给业务表
  - 复验：dev dry-run 绿 + prod dry-run 确认无重复（恰好 1 条）+ prod apply 新门禁 13/13
- [ ] **1e** 迁 `Dictionary`（按新系统实际用到的 dictType 过滤）
- 武汉中南(加盟122)字典已备，**本批不迁武汉**（用户确认仅斗门珠峰），加盟路径留下一批
- 别名表 `school_alias_map.csv`（脏名→规范）在 Phase 3 迁学生时才需要，Phase 1 先不做

### Phase 2 — 用户与权限
**探查结论（2026-05-29，只读）：**
- `system_users` 字段：username(账号,≤30)/password($2a$)/nickname/email/mobile/sex/avatar/dept_id/**extra_dept_ids(扩展管理部门→多校区线索)**/post_ids/status(0正常1停用反转)/join_time。
- **⚠️ 角色/岗位数据失真**：`system_role` 13+ 业务缩写（HCD区域校长/CD校区校长/CC课程顾问/SA班主任/EnglishTR·ChineseTR教师/TMK电话销售/MKT地推/OA业务助理…），但**斗门珠峰业务相关 22 人全挂 HCD** + 1 super_admin；`system_post` 仅 ceo/项目经理/普通员工 3 种且全是"普通员工"。→ **角色表/岗位表都不能用来定岗位**。
- **真实岗位从业务行为反推**：`classes_teacher.user_id`→teacher；`trade_order.seller_id`/`marketing_leads.sales_user_id`→sales；`marketing_leads.telemarketing_user_id`→sales(电话)；`marketing_leads.receptionist_user_id`→receptionist；`system_dept.leader_user_id`→campus_admin；`system_role.code=super_admin`→super_admin（此 code 可信）。一人多业务位置→多 UserRole。
- **用户范围**：dept=114 有 16 人（含校区公共账号 id=199）；斗门珠峰业务实际引用 22 人（dept=114 的 14 + **跨校区服务**：斗门井岸113 的 5、印象城119 的 2）。
- **待用户决策**：① 用户范围（仅 dept=114 / 并集业务相关 / 全量）② 角色来源（业务反推 / 保守默认 / 人工）③ 跨校区服务者主校区如何设。

- [x] **`02_users.ts` ✅ prod apply 完成 2026-05-29**：24 用户迁入（并集 25，1 个旧库已软删跳过）+ 密码 `$2a$` 原样 + campusId/UserCampus=斗门珠峰 + UserRole 业务反推（teacher 11/sales 10/campus_admin 1/super_admin 1，无角色 2 人）。`verify-migrate-phase2-users.mjs --prod` **10/10 全绿**。
  - 幂等三层：idmap → username findFirst 兜底 → UserRole deleteMany 重建 + UserCampus upsert
  - 安全门禁：归属(campusId==114)+唯一性(username 无重复) 内联事务断言（users 非 RLS 表，未误用 RLS 校验）
  - username 冲突跳过保护（不覆盖现有账号）；`UserOrganization` 暂不建（直营单租户靠 campus→org 间接归属，主体级角色后续加盟再加）
  - ⚠️ **遗留**：① 1 个被业务引用但已软删的用户未迁，Phase 3 若 seller/teacher 引用它需补迁或置 null ② 无角色 2 人（含校区公共账号）迁入但无法登录，待人工配角色 ③ 跨校区服务者主校区暂设 114，待其原校区(113/119)迁移时校正

### Phase 3 — 学生与营销
- [x] **3a `03_students.ts` ✅ prod apply 完成 2026-05-29**：1081 学生 + StudentDetail + 学校关联。`verify-migrate-phase3-students.mjs --prod` **9/9 全绿**。
  - **学校别名映射两段式**：① `03b_build_school_alias.ts` + pinyin 反向匹配生成**候选草稿**（规范名转拼音首字母/全拼 + **真子序列匹配** `ZHZFSYXX`⊂`ZHSDMQZFSYXX` + **跨 level 兜底**九年一贯"学校" + 噪声丢弃 ZW/QS）→ `_data/school_alias_draft.csv`。② **人工复核**（Codex 门禁：低置信 subseq 不可自动入库）→ `school_alias_reviewed.csv`（51 条确认映射，可提交）：剔除误配（ZHSRZYEY→明日之星、ZHXQXX→十九小学等）+ 手补高频未匹配（ZHDMQSYDEXX 181人→第二实验小学、苹果树 65、东方伟才 11）。`03_students.ts` **只读 reviewed**。复核后命中 **749/1081=69%（不降反升且零误配）**，未匹配留 null。
  - 归一化：`normalizeSchoolClass` 算 normalizedGrade/normalizedClassNo（校英）。gender 1男/2女直迁。
  - students **受 RLS** → 必填 organizationId=HQ + `assertVisibleInTx` 内联校验（这次真有牙齿，orgId 错→不可见→回滚）。
  - 幂等：idmap → DB 自然键(name+mobile+campusId)兜底 → StudentDetail upsert(studentId) + CampusSchool upsert。
  - **双门禁（Codex 第四轮）**：① reviewed 别名表每条映射强制校验在目标库 SchoolDict 命中，缺失则 **fail-fast throw 拒绝迁移**（防写错规范名被静默吞成 null）② 学校命中数 < 基线 740（实测 749）→ 迁移期事务回滚 + verify 期断言 `≥740`，防 reviewed 退化导致命中骤降还静默通过。
  - ⚠️ 遗留：① memberUserId 全 null（家长 member_user 未迁，后续回填）② 未匹配学校 270 人 campusSchoolId=null ③ 首轮 draft 误配建的孤立 CampusSchool(无学生关联)残留 prod，待清理 ④ reviewed 别名表建议用户终审（复核人是 Claude）
- [x] **3b `04_marketing.ts` ✅ prod apply 完成 2026-05-29**：Lead 1081 + FollowUp 117 + Visit 726。`verify-migrate-phase3b-marketing.mjs --prod` **12/12 全绿**。
  - leads campus=114 一对一（=学生数）；follow/visit 按 student_id ∈ 已迁学生范围，经 student→lead 映射补 leadId。
  - **Lead + Visit 受 RLS** → organizationId=HQ + assertVisibleInTx 双校验；FollowUp 不受 RLS → 归属断言。
  - 引用：student→Phase3a idmap、user→Phase2 idmap（未迁置 null，实测 0）；幂等 Lead upsert(studentId) + follow/visit idmap。
  - 退化门禁：verify 加 lead≥1080/follow≥110/visit≥700 基线。
- [x] **3c `05_referrals.ts` ✅ prod apply 完成 2026-05-29**：转介绍 379 条（旧 student_student_referral 全表 4022，斗门珠峰范围 379）。`verify-migrate-phase3c-referrals.mjs --prod` **5/5 全绿**。
  - 旧 student_id=被介绍学生 → 经 student→Lead 映射（预加载 campus=114 lead 的 studentId→id）填必填 leadId；referrerName 保留(350/379)；**referrerStudentId 保守 null**（旧 user_id 是会员非学生，无法可靠映射，后续可增强）。
  - Referral 不受 RLS → 归属断言（leadId 关联斗门珠峰 lead）；幂等 idmap；verify 退化基线 ≥370。

### Phase 4 — 产品
- [x] **`06_products.ts` ✅ prod apply 完成 2026-05-29**：CourseCategory 13 + Course 84 + CourseSku 343(+期模板343) + Goods 1。`verify-migrate-phase4-products.mjs --prod` **9/9 全绿**。
  - **结构差异**：旧芋道 mall（spu102/sku371/cat22，"每季节独立 spu"）→ 新双课程体系。用户决策**方案1 一对一硬迁**（人工≈0，全自动）。
  - 分流（按 category）：课程类(67/68/73/71/80/79/72/78/76)→Course+CourseSku+期模板；教辅(74)→Goods；押金(69)/券(75)/测试(19/61)→跳过(17 spu，新系统有 Deposit/Coupon)。
  - seasonality（决策）：spu.season_tag 有→seasonal(解析季节1期)/无→rolling；实测全 seasonal（343），印证旧"每季节独立 spu"。
  - 期模板简化 1 期（seqNo=1，旧 sku 扁平无期概念）；CourseSku.organizationId=null（总部标准全平台可见）。
  - **双档价修正（2026-05-29 用户反馈：斗门珠峰执行优惠档）**：旧库 price≈market_price(340/343 相等)，映射 `price=旧market_price`(标准档划线价)/`priceB=旧price`(优惠档实收价)，期模板 tuition/tuitionB 同理；**Campus.priceTier 1→2**(斗门珠峰优惠档)。重跑 01+06 幂等，prod 343 SKU 全有 priceB。少数 market>price 还原真实折扣。
  - 幂等 idmap(category/spu/sku/goodsSpu)；退化门禁 Course≥60/sku≥280(迁移期回滚)+verify cat≥12/course≥80/sku≥330。
  - **价格门禁（Codex 第五/六/七轮）**：① 价格解析**去 `||0`**（曾把缺失/非法价 null/NaN 静默伪装成 0），改显式校验：`<=0`/NaN 的 sku 收集后 **fail-fast 拒绝迁移**（不静默写 0）② 迁移期 + 验证期双重断言 CourseSku price/priceB + 期模板 tuition/tuitionB **全 >0** + 斗门珠峰 priceTier=2 配套 ③ **count 门禁显式列 `{x:null}`**：SQL 三值逻辑 `NULL<=0=UNKNOWN`，单 `lte:0` 漏 NULL（lessons #155），负向测试证明新门禁拦住 null/旧写法放过。实测课程 sku 价格全干净，门禁防未来退化。
  - ⚠️ 遗留：① 多期/isAnnualPlan/续费档等高级特性留 UI 按需补 ② 24 个体验课/福利课 period=0（无固定课时，正常）③ 分流按旧 category id 硬编码（一次性迁移）④ 其他校区迁移时各自 priceTier 按实际设

### Phase 5 — 交易（最复杂）
- [ ] `Order` / `OrderItem` / `OrderItemPeriod` / `Payment` / `Refund` / `Deposit` / `Agreement`
- [ ] 重点：订单状态机 v3.0 状态映射、金额元→分、支付方式三路径口径

### Phase 6 — 课时
- [ ] `ClassHour` / `ClassHourLedger`(账本重建) / `ClassHourAdjust`(7→4 映射)

### Phase 7 — 教务
- [ ] `Classroom` / `Class` / `ClassStudent` / `ClassTeacher` / `Schedule` / `Attendance` / `Homework`

### Phase 8 — 优惠 / 财务审计
- [ ] `Coupon` / `Combination` / `PromotionCode` / 监管对账

---

## 6. 待办风险点（动手时逐一核实）
- ~~密码 hash 前缀是否全为 `$2a$`~~ ✅ Phase 0 已验证全 `$2a$`，可原样迁移
- 旧→新 状态码 / 枚举映射差异（`trade_order.status` int / `pay_status` bit / 课时调整 7→4），需逐一建映射表
- **金额单位逐表不同**（已实测）：`trade_order.*_price`=分（fenDirect）、`student_class_hour.tuition`=元（yuanToFen）。**每张表迁移前先核对字段注释/类型**
- 季节性课程：`student_class_hour` 已带 `season_tag`/`season_year`/`course_id`/`root_category_id`，可直接对应新系统双课程体系（lessons #141）
- 时区：旧 MySQL `datetime`（无时区）vs 新 PG `timestamp`，注意 lessons #140 漂移
- 唯一约束冲突：username partial unique、SchoolDict(city,name,level) 等
- 跨校区学生（`student_student_dept` 一生多挂）：先迁单校区时如何取舍主属
- 学校名录可从 `student_detail.{nursery_school,primary_school,middle_school,high_school}` + `grade`/`classes` 真实数据**提取去重**生成 SchoolDict（无需用户另备 Excel）

---

## 7. 下一步（阻塞项）
**需要用户提供：**
1. MySQL dump 文件路径（或旧库直连信息）
2. 学校名录来源（Excel 文件 / 同意按城市区划生成种子）

拿到 dump 后立即进入 **Phase 0 探查**（纯只读，安全），产出旧库结构报告，再逐 phase 细化字段映射。
