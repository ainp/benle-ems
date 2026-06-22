# 任务清单 - 多校区教务管理系统逆向与重构工程

## 2026-06-22：prod 从头重迁（89f2b18 纳入 single-run）+ dev 镜像 🚧 规划已定·待批准开工

> **触发**：`89f2b18` 给 `01_org_campus.ts` 补 `aliveById` 幽灵防御（迁移代码改动）。
> 按铁律 [[reset-remigrate-on-code-change]] 升级为**从头重迁**，把该改动纳入一次干净 single-run provenance。
> **用户决策（2026-06-22）**：① 先跑完整 dev 彩排再动 prod；② 按现有 main 干净重迁，不改任何迁移逻辑、旧库源不动。
> 照做手册：`docs/prod-remigration-and-dev-mirror-runbook.md`（A1→A6 + B1→B2，上轮 #320/#321 实战验证）

### 本轮核查结论（开工前已查实）
- ✅ `src/` + `prisma/`（schema/migration）自上次 prod 重迁(`af7cdf3`)后**零改动** → 最新 migration 仍 `20260617022349_add_dual_account_type`，db-reset 重建 schema 正确（含双账户列）。
- ✅ 迁移代码改动**仅** `89f2b18`（01_org_campus aliveById 防御，纯兜底；从头重迁 idmap 已清不触发，行为与上轮等价）。
- 🟡 因 `src/`/`prisma` 零改动，**A1 ssh-deploy 本轮非强制**（prod 镜像已含全部 app 代码 + 双账户 migration）；但建议照跑以保 single-run provenance（镜像=当前 main HEAD）。
- ⚠️ prod idmap 残留 **182 个** `_idmap/*.prod*.json`（13 无后缀 + 169 带 dept 后缀）→ A3.5 必清，否则 `loadGlobalMap` 命中已清空旧 newId → FK 违反（lessons #316）。
- ⚠️ 工作区 3 文档未提交（deploy-guide/dev-setup/lessons #322 沉淀）→ 开工前先 commit，保持重迁期工作区干净。
- ✅ 前置就绪：dev 6 容器全 healthy / `.prod-tunnel.env` 有 `PROD_DIRECT_URL` / `.env.test.local` 有 `ADMIN_PASS` / `prisma/seed-data` 在。
- 校区 15 个（直营 9：114/113/115/116/117/118/119/120/121 + 加盟 6：122/123/124/125/126/127），catalog builder=114；字典覆盖 7 城市：珠海/中山/东莞/武汉/西安/榆林/神木。

### 阶段分工（prod 写入由**用户终端**执行；Claude 跑开工前置 + dev 彩排 + A5 只读校验 + B dev 镜像）

#### 开工前置〔Claude〕✅ 全绿 — 开工闸门已过，可进 prod A 阶段
- [x] P0 commit 工作区 4 文档（含本轮 todo）→ `cf594a9`
- [x] P1〔§3.5 dev 彩排〕首跑炸 locale（后台 C locale 把全角括号字节并入变量名，line 61）→ 治本 `${APP_MOUNT_SRC}` + 还原字典 + UTF-8 重跑 → **15/15 校区全绿** + L2 池(更新21226/新建3700/弃用8020) + 章10+签名7977 七牛。lessons #323
- [x] P2 dev verify：`verify-dual-account-migration` **12/0**（正规16298/假期8628）+ `verify-dual-account-gate` **闸门=0**（命中白名单11907全归账）✅

#### 阶段 A · prod 从头重迁 ✅ 全部完成
- [x] A1 ssh-deploy ✅ migration up-to-date + 6 容器 healthy
- [x] A2 db-reset ✅ 干净骨架（HQ/6角色/admin/12级别/4分类·2课程·18SKU·48期模板/11政策/3配置）+ 备份 `ems-before-reset-20260622-005739.sql.gz`(26M)
- [x] A3 字典 ✅ school_dicts **9671** / campus_schools 0
- [x] A3.5 清 idmap ✅ 182 个 → `_stale_20260622-010148_prod_remigrate`（dev idmap 未动）
- [x] A4 重迁 ✅ **15/15 校区**（2h40m54s；113 斗门井岸 45min 最慢）+ Layer2 自包含
- [x] A4.5 re-host ✅ 章 10 + 签名 **7977** → 七牛（agreements 12640 行 / http 残留 0）
- [x] A5 校验 ✅ verify **12/0**（正规16298/假期8628/Class1878）+ gate **0** + /api/file 章200(jpeg)·签名200(png)。⚠️ 排查到 RLS 假阴性 → lessons #324
- [x] A6 重启 ✅ app-claude healthy + http 200（白名单缓存刷新；Claude 代做）

#### 阶段 B · prod → dev 完整镜像 ✅ B1/B2 完成（待用户登录验收）
- [x] B1 remirror ✅ data-only：dev 备份26M + prod dump + TRUNCATE载入；orders21724/items37108/periods30959/skus354/courses36/classes(courseId)1878
- [x] B2 dev verify ✅ **12/0**（正规16298/假期8628/Class1878，与 prod A5 逐项一致 = dev=prod 镜像成功）
  - [ ] 待用户 dev 登录验收（校区只剩真实 15、课时分常规/假期、班级品类+账户徽标）

### 最终验收清单（runbook §8）
- [x] dev 彩排 verify 全绿（P2 开工闸门）
- [x] A5 prod verify + gate 全绿
- [x] prod 校区只含真实 15 校区（A4 15/15；用户 smoke 可终验）
- [x] prod 学生课时常规/假期分账户、归账正确（12/0）
- [x] 章/签名搬七牛、`/api/file` 读 200（章 jpeg / 签名 png）
- [x] B2 dev verify 全绿 + dev=prod 计数一致（16298/8628/1878 逐项相等）
- [ ] dev 可用 `admin` / `ADMIN_PASS` 登录、双账户 UI 正常（待用户验收）

---

## 2026-06-19：prod 从头重迁（count 修复升级为标准重迁）+ dev 镜像 🚧 进行中

> **触发**：`c42540b`（订单课时 count 漏乘修复）改了 `05_orders.ts`。上次靠两个 patch 增量打 prod；
> 按铁律 [[reset-remigrate-on-code-change]] 升级为**从头重迁**——重迁后 05_orders 天生带 count 修复，
> **两个 patch 脚本本轮不跑**（`patch_backfill_qty_period_hours` / `patch_rebuild_dual_account_pool`）。
> 照做手册：`docs/prod-remigration-and-dev-mirror-runbook.md`

### 核查结论（DBA + DevOps）
- ✅ `617d720..HEAD` **prisma/ 零改动** → 最新 migration 仍 `20260617022349_add_dual_account_type`，db-reset 重建 schema 正确（含双账户列）。
- ✅ `seed-prod.cjs` / `seed-data/` 自 617d720 零改动 → 骨架 seed 不变。
- ⚠️ 自 617d720 有 17 个 `src/` 应用改动（合同 PDF 瘦数据 / 订单课时账户池显示 / businessType 归位 / 课程管理页重构）→ 迁移数据正确性不依赖，但决定 prod UI 是否最新 → **用户拍板先 A1 部署**。
- 校区 = **15 个**（直营 9：114/113/115/116/117/118/119/120/121 + 加盟 6：122/123/124/125/126/127），catalog builder=114。字典覆盖 7 城市：珠海/中山/东莞/武汉/西安/榆林/神木。

### 分工 & 步骤（prod 写入由用户终端执行，Claude 只读校验 + dev 镜像）
- [x] A1〔用户〕`./deploy.sh prod ssh-deploy` ✅ No pending migrations + 5 门禁全绿 + seed 骨架(4分类/2课程/18SKU/11政策/3配置)
- [x] A2〔用户·交互〕`./deploy.sh prod db-reset` ✅ 七牛清空 5959/0 + 干净骨架(HQ/6角色/admin/12级别/4分类·2课程·18SKU·48期模板/11政策/3配置) + 备份 ems-before-reset-20260619-210355.sql.gz
  - 🔁 首跑卡步骤4七牛 wipe：本地代理 **fake-ip 模式劫持** `rs-z2.qbox.me`→198.18.0.5 黑洞超时；前3步已执行（DB 已备份+已 migrate reset 成空库，字典已清，seed 未种）。
  - 修复1（DNS）：代理 `fake-ip-filter` + `DIRECT` 规则放行七牛域名后缀（qbox.me/qiniuapi.com/qiniu.com/qiniup.com/qiniucs.com/qnssl.com/clouddn.com）；实连 4 域名全真实 IP 秒回。
  - 重跑仍卡：remoteAddress 已是真实 IP（120.232.101.13）但 `POST /batch` 5s 收不到响应 → 根因=**1000-op 单批太大 + SDK 默认 5s timeout**，与代理无关。
  - 修复2（脚本治本）：`wipe-qiniu-bucket.mjs` 加 `useHttpsDomain=true` + CHUNK 1000→200 + 每批重试3次。本地跑立即生效 → **重跑 db-reset 收尾**。
- [x] A3〔用户·UI〕导入 7 城市学校字典 ✅ 9671 条(珠海715/中山912/东莞1024/武汉3166/西安3644/榆林129/神木81)；归一化正确(无「市」)；campus_schools=0
- [x] A3.5〔Claude〕清 prod idmap ✅ 182个(13无后缀+169带dept后缀)→ _stale_20260619-212931_prod_remigrate；dev idmap 未动(182)
- [x] A4〔用户〕`migrate-all --apply --prod` ✅ 15/15 校区全绿（114:663s/113:2568s/115-121各~10min/122:245s/123-127快）总~2.7h；前置 SSH隧道+PROD_DIRECT_URL
- [~] A5〔Claude·只读〕校验：双账户迁移 12/0 ✅ + gate ✅ + count修复(Layer1)✅(林煜俊80/80,全局漏乘残留0)
  - ⚠️ **发现 Layer 2 缺口**：06m 纯迁旧库 student_class_hour(缺账户/游离钱包)→账户池偏少。L2 重建逻辑只在 patch_rebuild_dual_account_pool、没进 06m。
  - dry-run 量化：新建 3639 缺账户 + 弃用 7625 游离钱包；periodRemains 256535→323400(**学生课时余额恢复+66865**)。林煜俊 ClassHour 仅 80(应160)。
  - 用户决策 B：治本——把 L2 重建纳入编排器**全局后置阶段**(非字面改 06m，因 L2 是跨校区全局聚合，per-dept 06m 做不了)，db-reset+重导字典+全链重迁。
  - 方案：migrate-all.ts 后置段(05x 之后)加 spawn patch_rebuild_dual_account_pool(复用已验证逻辑，DRY+幂等+快照回滚)；待用户批准实现。
- [x] L2 实现：migrate-all.ts 05x 段后加「Layer2 双账户池全局后置」spawn patch_rebuild_dual_account_pool（复用已验证逻辑）✅ tsc 0 错 + skip-backup 兼容确认
  - dev 现状：字典 9671 + 林煜俊 ClassHour=160（旧 patch 镜像态，非新编排器产物）；prod 刚重迁=80（证 L2 缺口）
  - ⚠️ deploy.sh dev db-reset 用 seed.ts（污染）→ dev 彩排手动绕过 seed.ts。用户选**完整 dev 彩排**。
- [~] dev 彩排（手动复刻 prod SOP 绕过 seed.ts）— 进行中
  - [x] 1 dump dev 字典 9671→/tmp [x] 2 migrate reset --skip-seed + ems_app 密码 [x] 3 seed-prod 骨架(4分类/2课程/18SKU/11政策)
  - [x] 4 还原字典 9671 [x] 5 清 dev idmap 182→_stale [~] 6 migrate-all --apply(dev,含L2后置) 后台跑 bkl1ywaxt
  - 插曲：本地 prisma/seed-data 缺失(git tracked 6文件但 working tree 丢)→git restore 恢复+cp 容器；.env.test.local 非 shell-source 格式→grep/sed 提取 ADMIN_PASS
  - [x] 6 migrate-all dev 15/15 + L2 后置自动跑(更新20764/新建3639/弃用7625==prod dry-run) [x] 7.1 林煜俊 dev=160 [x] 7.2 L2 复跑 dry-run=0 改动(自包含)
  - 🐛 **dev 彩排抓到真 bug**：L2 后置后双账户校验 11/1——767 个 holiday 账户 seasonTag=NULL（patch 新建用 oi.seasonTag，多季订单为 null）→ accountType↔seasonTag 不一致。直接 prod 重迁会带过去。
  - ✅ 修复 patch_rebuild_dual_account_pool（3处）：periods 补 seasonYear + seasonTag 改从 period `seasonYear_season`/`Y` 构造(与 accountType round-trip 一致) + 复用路径也写 seasonTag(幂等自愈)。tsc 0 错。
  - ✅ dev 重跑修复 patch → 双账户 12/0 + holiday-null 残留 0。
- [x] dev 彩排-2（修复后从头重迁）✅ 15/15 + 双账户 12/0 + 林煜俊160 + holiday-null残留0 + L2复跑dry-run=0改动（自包含铁证，不靠事后补）
### prod 路 X 完整从头重迁（含修复后 L2 自包含 + seasonTag 修复）— 用户选严格 single-run provenance
- [x] A2'〔用户〕`./deploy.sh prod db-reset` ✅ 七牛 0 对象(秒过) + 干净骨架 + 备份 ems-before-reset-20260620-020025.sql.gz(25M)
- [x] A3'〔用户·UI〕重导 7 城市字典 9671 ✅ 复核全绿(珠海715/中山912/东莞1024/武汉3166/西安3644/榆林129/神木81)+归一化正确+campus_schools=0
- [x] A3.5'〔Claude〕清 prod idmap 182→_stale_..._prod_routeX，剩 0
- [x] A4'〔用户〕`migrate-all --apply --prod` ✅ 15/15 + L2 后置自动跑(更新20764/新建3639/弃用7625==dev) 总~2.7h
- [x] A5'〔Claude〕校验全绿：双账户 **12/0** + gate指标0 + 林煜俊**160** + holiday-null**0** + count漏乘残留**0** + L2 dry-run**0改动**(自包含)；池值867857/323400==dev彩排2
- [x] A6〔用户〕`docker restart app-claude` ✅ 刷双账户白名单缓存
- [x] B1〔Claude〕`remirror-dev-from-prod.sh` ✅ dev←prod data-only 镜像（dev 兜底备份 /tmp/dev-backup-20260620-044830.sql.gz）
- [x] B2〔Claude〕dev verify ✅ 双账户 12/0 + 林煜俊160 + holiday-null0 + **8 关键表 dev==prod 逐项相等**(orders21642/items36977/periods30843/ch33055/orgs6/campuses15/classes1876/dicts9671)
- 代码已提交 cb0cd3f

### ✅ 从头重迁工程全部完成（2026-06-20）
- count 修复(Layer1) + L2 双账户池纳入编排器自包含(Layer2) + seasonTag round-trip 修复 + 七牛 wipe 健壮化
- prod 路X 完整从头重迁 15/15 + 全验证全绿；dev=prod 字节级镜像
- **关键：dev 完整彩排（用户坚持）抓出 seasonTag bug（767 例）避免污染 prod** — 彩排价值兑现

## 2026-06-19：订单课时「数量(count)」迁移漏乘修复（两层）✅ prod 已上线

> 现象：林煜俊 o202606172119571（秋季 40课时×**数量2**=80）新系统只显示「本单购买 40 课时」，
> 两单合计应 160 实显异常。举一反三发现是全量迁移 bug。

### 根因（已坐实，纯迁移 bug，运行时代码正确）
- 旧库课时模型 = `period`(单位课时) × `count`(份数/数量)；`price` 也是**单位价**；`pay_price`/`material_price` 是**总额**。
  - 验证：`pay = price×count − adjust + material`（38402: 779600−109600+40000=710000 ✓）；旧 UI「共160课时」= Σ(period×count)。
- `scripts/migrate-legacy/05_orders.ts` 只取 `num(i.period)`，**丢弃 count**：
  - `:283 originalPrice = num(i.price)` → 漏乘（取单价 ¥3898 而非总价 ¥7796，即 Image 5 划线价错的原因）
  - `:294 period`、`:324 periodHours` → 漏乘（取 40 而非 80）
- 运行时 `order-price-builders.ts:192/109` 已正确 `×quantity`；lessons #105 确立 rolling「1订单=1累加余额」→ **修法 = 单期 periodHours = period×count，不展开多期**。

### 规模（dev 镜像=prod）
- 受影响课程项 **3217** | 去重订单 **3014** | 去重学生 **2101** | 课时缺口 **82757**（占全部课程课时 7.6%）
  - status=10 已支付 2778 项/64029 课时；status=0 未支付 439 项/18728 课时
- 最常见形态 `period=1 × count=20`（按节售卖的季度课迁成 1 课时）。

### 「错了不止一个地方」=两层
- **Layer 1 期级**：`OrderItemPeriod.periodHours` + `OrderItem.period/originalPrice` + 期级 `tuitionOriginal/tuitionDiscount`
  → 修后「本单购买 X 课时」、原价/优惠、期级选班/退费/转期口径正确。
- **Layer 2 账户池**：`ClassHour`（账户余额「剩X/Y」）。06m 取自旧库 `student_class_hour`，被「游离钱包清零」搞乱 +
  缺账户（林煜俊秋季 80 课时旧库无任何 student_class_hour 记录）→ 即使修 Layer 1，账户池仍偏少。
  需按订单权威值（Σperiod×count − 已消耗）补齐/对账，**dev 先验证影响面再定 prod**（防游离钱包重复计）。

### 执行方式（已获用户批准）
- 改迁移代码（防未来重迁复发）；**dev 全链重迁验证**；**prod 走幂等定向回填脚本**（只 UPDATE 受影响字段，绝不碰 consumed/classId）。

### 待办
- [x] L1-1 改 `05_orders.ts`：hoist `count`；originalPrice/period/periodHours 乘 count；tuitionOriginal/Discount 自然纠正
- [x] L1-2 写幂等回填脚本 `patch_backfill_qty_period_hours.ts`（签名匹配 `no|courseName|skuName|数量`，idmap 已陈旧弃用）
- [x] L1-3 dev 回填 + 验证：林煜俊秋季 40→80、两单 160；全量缺口归零(1088710==1088710)；不变量 0 违反；幂等 0 需改；原价 ¥7796/优惠 ¥696
- [ ] L1-4 dev 全链重迁验证（评估：backfill 已用同公式同源逐字节复刻，且幂等/不变量全绿 → 建议作为可选冗余，避免扰动其他在迁 dev 工作）
- [x] L2-1 影响面测量：双向背离(少4150/多2859/游离7620)；全量重建剩余 +215k（含 +123965 游离钱包考勤少算风险）
- [x] L2-1b 用户定 **delta 保留法**：剩余=旧池剩余+(新购买−旧购买)，保留旧库消耗；写 `patch_rebuild_dual_account_pool.ts`（ledger 守卫+快照回滚+幂等）
- [x] L2-1c dev 重建 + 验证：林煜俊池 28/80→**108/160**；逐条 2026单80/40+秋季80/68（消耗精确分摊）；净增 +66629(风险膨胀消除)；幂等 0 变化；tsc 0 错
- [x] L2-2 汇报 dev 结果，用户确认 prod；prod ClassHourLedger=0（无脱钩风险，无需 --force-ledger）
- [x] L1/L2 prod 回填 + 只读验证全绿：林煜俊 80+80=160 / 原价¥7796 / 账户池 28/80→**108/160**；全量缺口 0（1088710）；双账户池 867181/322894；L1+L2 prod 幂等 0 变化；两份 pg_dump(25M) + 快照 `_review/rebuild_dual_pool_snapshot.prod.json` 已存可回滚
- [ ] lessons 沉淀（进行中）
- [ ] UI 复核（可选）：订单详情「本单购买80」「账户余额 剩108/160」「原价¥7796」——后端数据已确认，渲染路径(order-query.service.ts→OrderClassHours.tsx)读同字段

## 2026-06-19：课程管理页 UI/UX 重构（系统设置 → 课程管理）✅ prod 已上线

> 应用 skill：redesign-existing-projects（去拥挤/留白/非对称栅格）+ minimalist-ui（warm monochrome/扁平/1px 边框）。
> 约束：沿用现有 shadcn/ui + Tailwind v4，不换字体/图标库（铁律「最小影响」），不做侵入式迁移。

### 完成情况
- [x] 布局并排 2:1（`courses-tab.tsx`：分类 `lg:col-span-2` + 级别 `lg:col-span-1`，列表全宽；小屏堆叠）
- [x] 课程级别收窄（`max-h-[360px]`）+ 加「班级级别选项，统一在此维护」说明（`courses-level-section.tsx`）
- [x] 通用字典子 tab 移除，直接渲染学校字典（`dicts-tab.tsx`，清理死代码 GeneralDictsSection）
- [x] 课程列表「隐藏下架（34）」开关默认开启 + 计数（`courses-list-section.tsx`）
- [x] tsc 0 错；dev Playwright 9/9；prod Playwright（只读）9/9（默认隐藏 2 上架 → 关闭显 36；通用字典/ class_level 已无；班级级别下拉 12 项正常）
- [x] `./deploy.sh prod ssh-deploy` 成功，健康门禁全过
- 验收脚本：`scripts/verify-courses-ui-dev.mjs`（dev/prod 共用，`BASE=` 切换）

### 背景（调研已确认）
- 「课程级别」section（`/api/class-levels`）与「字典管理 → 通用字典」读同一张表 `Dictionary[dictType=class_level]`（12 条），班级 dialog 级别下拉同源。真理源唯一，但**两个 UI 入口重复展示** → 混乱。
- DB 实测：通用字典当前**只有 class_level**；课程 **34 下架 / 2 上架**（历史迁移课程淹没列表）。
- 布局：课程分类 / 课程级别 / 课程列表 **三块纵向堆叠**，各自滚动 → 挤迫。

### 待办（实现阶段勾选）
1. 布局重排 `courses-tab.tsx`：课程分类（左 `lg:col-span-2`）+ 课程级别（右 `lg:col-span-1`）并排 2:1；课程列表全宽在下保持不变；小屏自动堆叠。分类列表加高、级别列表收窄。
2. 课程级别归一：通用字典过滤 `class_level` + 空态指引「请在课程管理维护」；课程级别 section 加一行说明（同时供班级级别下拉，唯一维护入口）。
3. 课程列表「隐藏下架（N）」Switch，默认开启，过滤 `status===0`，复用课程分类同款样式。
4. 视觉细节：标题/留白/分隔线/hover 统一（两 skill 精神，非破坏式）。

### 验证
- `npx tsc --noEmit` 0 错；dev 重启后 Playwright 截图核对布局/开关/通用字典无 class_level；班级 dialog 级别下拉正常；部署 prod 复核（铁律 17/18）。

### 风险/回滚
- 纯前端展示层改动，零 schema/API 行为变更（class-levels、dictionaries、班级 dialog 取数均不动）；通用字典过滤为一行 filter 可即时回退。

---

## 2026-06-19：迁移合同回填 + 按需 PDF（修订单详情合同瘦数据）

> 触发：订单详情「合同」卡两份都显示「(第1份)」、课程名空、课时空、¥0.00、「PDF 生成中…」永久卡。
> 用户用旧系统证明合同数据完整（图3 协议内容齐全 + 图4 带签名/盖章 PDF）。

### 根因（已定位）
- `scripts/migrate-legacy/05_orders.ts:343` 对「mysql2 已自动解析的 JSON 对象」再 `JSON.parse(对象)` → 抛错被 catch 吞 → `formDataJson` 全存 NULL，**且结构化字段从未提取**。
- 全库 **12610 份合同 100% 瘦数据**（dev 实测：courseName/orderItemPeriodId/totalAmount/signedAt/pdfUrl 全空，sequenceNo 全 =1）。
- 「第X份」靠 `orderItemPeriodId → displaySeq`（lessons #125），NULL 导致全部 fallback 到 sequenceNo=1。

### 已验证的事实
- 旧库 `form_data` 是富 JSON，含全部协议字段 + 3 图 URL（seal/buyer_sign/representative_sign，均在旧 CDN `statics.beloveddrama.com`，实测 HTTP 200 活着）。
- 全库签名分布：8441 份有 buyer_sign、5150 份无（无签名者 PDF 降级显示姓名）。
- 新 PDF 生成器 `agreement-pdf.service.ts` 是唯一硬编码模板（PDFKit + 内联条款），已 1:1 复刻旧版；校方信息来自 campus seed。
- gender 口径：Agreement/PDF 用 `0=女/1=男`；旧 `"男"→1, "女"→0`。
- 金额：卡片 `totalAmount←实付total_price`；PDF 视觉对齐从 formDataJson 还原旧版（学费=period_price 原价/应付=pay_price/实付=total_price/备注=remark/校方代表=representative）。

### 用户拍板（2026-06-19）
- A：范围 1–3 + 4（视觉对齐**要做**）+ 5 + 6（dev→prod）
- B：**纯按需生成，不存 pdfUrl、不做懒缓存**（每次现生成）
- C：迁移脚本 bug 折中修（修 05_orders.ts，但不为它单独触发全库 reset，下次正常重迁自验）

### 任务清单
- [x] T1. 抽共享映射 `src/lib/agreement-form-data.ts`：
  - `LegacyAgreementFormData` 类型 + `mapFormDataToAgreementFields(fd)`（→结构化列，回填脚本&迁移脚本共用）
  - `extractLegacyDisplayValues(fd)`（→视觉对齐展示值，按需路由用）
- [x] T2. 回填脚本 `scripts/migrate-legacy/06x_backfill_agreement_fields.ts`（连旧库，dry-run 默认 + execute/--force，幂等）：
  - 按 agreementNo 取旧 form_data → mapFormDataToAgreementFields → update（仅已迁移合同）
  - 派生 orderItemPeriodId（agreement.orderItemId→该 item seqNo=1 的 period.id；无 period 留 null）
  - re-host buyer_sign → 七牛（uploadFile → /api/file/{key}）→ signatureUrl；无签名留 null
  - formDataJson ← 整个 form_data 对象
- [x] T3. 按需 PDF 路由 `GET /api/agreements/[id]/pdf`（withAuth orders:read + 行级可见性）：复用 renderAgreementPdfBuffer 流式返回，不落盘；迁移合同（formDataJson 非空）注入 formDataJson 展示值
- [x] T2b. 签名 re-host admin API `POST /api/admin/rehost-agreement-signatures`（super_admin，dryRun/limit/orderNo，幂等分批）：旧 CDN→七牛 /api/file
- [x] T4. 模板视觉对齐 `agreement-pdf.service.ts`：renderFrontPage 支持迁移合同 override（学费原价/材料费/应付/实付/备注/校方代表+手写签名/期课时label）；signatureUrl 也走 signAttachmentUrl
- [x] T5. 修迁移脚本 bug `05_orders.ts`：用 parseLegacyAgreementFormData + mapFormDataToAgreementFields + 派生 orderItemPeriodId + signatureUrl（不重迁，下次自验）
- [x] T6. UI `agreement-list-card.tsx`：移除「PDF 生成中…」+ 60s 轮询；status=1 统一「查看合同」按钮 → 新路由
- [x] T7. dev 全链验证：tsc 0 错 + 回填 14/14（verify-agreement-backfill-dev）+ re-host 6/6（verify-agreement-rehost-dev）+ 两份 PDF 像素级对齐旧版图4（Read 核对：学费3898原价/材料200/应付4098/实付3750/备注348/红章/校方+乙方手写签名/2026-06-06）
- [x] T8. prod：部署(exit 0) → 06x --prod --apply 回填 12610(0漏) → rehost 7959全量收编七牛(sig_oldcdn=0) → prod UI/PDF 14/14 + PDF Read 像素对齐旧版。两次 commit+push。
  - prod 踩坑：① 本地 tsx 经 SSH 隧道连 prod，逐条 findFirst×12610 极慢 → 改批量 IN 单查 ② playwright request.post 默认 30s 超时，limit 500 单批崩 → limit 100 + timeout 600s（幂等续跑无损）③ zsh ssh wrapper → /usr/bin/ssh ④ macOS 无 timeout 命令

### dev 修复过程踩到的两个隐藏问题
- 第2份 signDate 旧库脏值（2026-12-31）→ signedAt 改优先 pay_date1（付款日干净）
- 纯日期 new Date 按 UTC 午夜解析 → +8 时区显示掉前一天 → parseLegacyDate 锚定 UTC 正午

### 备注
- 印象城旗舰校区 `contractSealUrl` 仍是旧 CDN http（公章未迁七牛，独立小问题，不阻塞——按需生成可 fetch）。

## 2026-06-16：学校选择支持跨城市（默认校区城市，可切邻市）

> 触发：珠海印象城旗舰校区地处珠海/中山交界，有中山坦洲学校学生来读；当前学校字典搜索城市锁死为校区城市，无法跨城找校。

### 关键发现（动手前核查）
- 后端早已支持 `city` 入参 + `?cities=true` 城市列表 + `?districts=城市`（`school-dict.service.ts`）
- dev 库实测：`campuses.city` 与 `school_dicts.city` 格式一致（均去「市」后缀：珠海/中山/东莞…）
- CampusSchool 无城市约束，跨城启用合法，`student.schoolId`→CampusSchool，无 RLS/迁移问题
- **纯前端改动**，3 文件，零后端/零数据库

### 范围（用户拍板）
- [x] 两处都加城市下拉（学生编辑弹窗 + 设置「添加学校」弹窗，同根问题共用 `useDictSearch`）
- [x] 城市下拉列出全部字典城市，默认选校区城市

### 任务清单
- [x] 1. `use-dict-search.ts`：城市状态下沉（city/setCity/cities），默认跟随校区城市，切换重置区划+结果
- [x] 2. `school-select-dict-panel.tsx`：dictMode 加城市下拉 + addToDict 用所选城市
- [x] 3. `schools-add-dialog.tsx`：搜索区加城市下拉 + addToDict 用所选城市
- [x] 4. tsc 0 错 + dev 端到端验证（默认珠海/可切中山/区划随城市刷新/跨城启用）
- [x] 5. 部署 prod（ssh-deploy exit 0，健康门禁通过，无新 migration）+ prod 验证 10/10 全绿
  - `scripts/verify-school-city-select-prod.mjs`：印象城旗舰校区(珠海) 动态解析；A1-A5 只读+安全清理；B1-B4 UI 城市下拉默认珠海可切中山检索坦洲。全绿。
- [x] 6. 沉淀 lessons #308（半成品后端 UI 接线 / 异步 option 验证竞态 / 数据格式实测）
- [x] 7. 清掉 `schools-add-dialog.tsx:15` 历史死导入 `SchoolDictRow`（tsc 0 错；类型擦除 runtime no-op，随下次功能部署带上线）

### 验证结果（dev 10/10 全绿）
- tsc 0 错
- `scripts/verify-school-city-select-dev.mjs`：
  - A1 城市列表含珠海+中山（7 城市）｜A2 跨城检索中山坦洲 56 条｜A3 城市隔离（珠海检索坦洲 0 条）
  - A4 区划随城市（中山 27 区划含坦洲镇）｜A5 跨城启用 round-trip（中山校→珠海校区→列表→清理）
  - B1 默认城市=珠海（placeholder 佐证）｜B2 城市下拉 7 选项默认珠海含中山
  - B3 切城市生效｜B4 中山下检索坦洲出结果
- 备注：B2 首跑因城市列表异步加载竞态误报，已在脚本加 option 挂载等待（纯测试修正，非功能 bug）

---

## 2026-06-16：总部角色正名 — 按岗位人工清单分角色（取代 06-15「一律 super_admin」）

> 触发：用户要求把总部员工从「06-15 一律 super_admin」改为按真实岗位分角色。
> 调研关键发现：① 旧库岗位字典(system_post)仅 4 类(董事长/项目经理/校长/普通员工)、且总部员工 post_ids 多为空 → **无法据字段推导运营/财务**，git diff 里那条 `su.post_ids` 改动无用已 revert；岗位映射只能按用户人工盘点的 **username=手机号显式清单**。② 新库无 `operations` role。③ 用户照搬的「总部运营总监/总部财务总监」正是系统现有 `hq_admin/hq_finance` 这两个 scopeRole 的官方中文名(SCOPE_ROLE_LABELS)。
> 决策（用户拍板，路线 X）：**运营总监 = super_admin + hq_admin**（投影超管 + orgScopeAll 看全公司，org_count=1 风险极小；与超管能力一致，差异仅界面徽标）；**财务总监 = finance + hq_finance**（投影 finance 不提权，orgScopeAll 看全盘含加盟财务，用户确认接受）；**林晓萍 = teacher + 不挂 HQ scopeRole + 仅主校区斗门珠峰**。无需新建 operations 角色。
> 最终映射（14 人，剔除已离职赖逸阳）：super_admin/hq_admin ×10（王丽英董事长/孙玮聪Bob + 8 运营总监含孙玮聪 6051 第二号）+ finance/hq_finance ×3（梁佩树/姚嘉莉/李建芬）+ teacher ×1（林晓萍）。

- [x] 1. 调研：旧库 post_ids / system_post 字典 / 新库 roles / auth.ts orgScopeAll / permissions.ts 投影 / hq-scope-roles.ts 守卫常量。
- [x] 2. 重写 `02h_hq_staff.ts`：`resolveHqAssignment(username)` 三档映射 + `HQ_FINANCE/TEACHER_USERNAMES` 显式清单 + `OFFBOARDED_USERNAMES`（赖逸阳，旧库 status 陈旧必须显式剔除，不能靠检测新库离职账号——db-reset 重迁后该账号不存在会复活）+ 自愈（`MANAGED_ROLE_CODES` 每人只留目标角色 deleteMany 其余 / scopeRole upsert-or-delete / UserCampus 全直营 vs 仅主校区）+ 分类门禁（6 类）。
- [x] 3. dev 验证：tsc 0 错 + dry-run 14 人分类正确 + apply（新建0/复用14/UserRole +14/-9）+ SQL 核对（财务/teacher 单一角色无 super_admin 残留 / 林晓萍仅斗门珠峰 + 不隶属总部）+ **幂等二次重跑增删全 0**（收敛=从头重迁可复现）。
- [x] 4. **prod 已上线（2026-06-16，用户授权）**：开 SSH 隧道(15432→VPS 21432) + 从 VPS .env.production.local 读 ems_prod 凭证构造 PROD_DIRECT_URL → dry-run 核对候选 14 人(与 dev 一致) → `--prod --apply`(pg_dump 备份 premig_02h_hq_staff_d100_2026-06-16_150208.sql.gz 23M)。新建0/复用14/UserRole +14/-14(prod 比 dev 脏)/UserCampus +118/-8/UserOrg +13/-0。
- [x] 5. prod 验证（psql.sh prod）：14 人逐行与 dev 一致——10×super_admin/hq_admin + 3×finance/hq_finance + 林晓萍 teacher/none/仅斗门珠峰；财务/teacher 单一角色无 super_admin 残留。lessons #307 沉淀。
- [踩坑] prod 连接陷阱：① zsh `_kaku_wrapped_ssh` 包装拦截 ssh → 用 `command ssh` 绕过；② prod .env POSTGRES_PASSWORD **带双引号**，VPS `source` 自动去引号(容器内连成功)但本地文本提取保留引号 → Plen=42≠40 认证失败 → clean() 去首尾引号修复。
- [x] 6. **Codex stop-time 二修**：teacher「仅主校区」收敛/门禁只在 HQ 直营范围内 → 残留非直营校区(加盟)会漏。改：收敛 `deleteMany {campusId:{not:mainCampusId}}`(删所有非主校区) + 门禁「total==人数且全主校区」。dev 构造武汉中南残留验证新版删除(UserCampus -1) + prod 重跑新版闭环(-0 无残留, total=1)。lessons #307 补「收窄到子集的收敛/门禁作用域必须是实体全集」。

## 2026-06-15（运维）：prod 部署构建隔离 — 方案 B（独立 git worktree）

> 触发：本次修复 prod 部署后 dev 前端整体白屏。根因 = `deploy.sh ssh-deploy` 本地 `next build` 写 host `.next`，而 dev 容器 `- .:/app` 共享该目录 → standalone static 被洗 + chunk hash 漂移（详见 lessons #306）。
> 即时修复：`docker restart app-claude` 重建恢复（dev 9/9 冒烟通过 + 全量 chunk 200）。
> 根治（用户选方案 B）：`cmd_ssh_deploy` 步骤1-2 改在独立 git worktree（repo 父目录 `.ems-deploy-build`）内 build + docker build：checkout HEAD + rsync 叠加未提交/untracked 改动（部署保真，无需先 commit）+ symlink 复用主仓 node_modules；产物 `.next` 落 worktree，主工作区零触碰；build 后清理 worktree。
> 验证：隔离脚本全绿——worktree build 后主 `.next/BUILD_ID` 不变 + dev chunk 全 200 + untracked 新文件/未提交改动都进 worktree + 明文密钥未进；`bash -n deploy.sh` 语法 OK。**下次真实 `deploy.sh prod ssh-deploy` 会自然端到端验证。**

## 2026-06-15（最新）：加盟商候选名单「总部成员泄漏」修复（orgMembershipWhere 分支②）

> 触发：用户截图——总部运营总监吕金鉴出现在加盟商「武汉中南」新增成员候选名单，其他总部同事没有。
> 诊断（查 dev 库）：14 名「总部」徽标用户中，**仅吕金鉴零校区**，其余 13 人都挂全部 9 个直营校区。
>   「总部」徽标只看 HQ UserOrganization 绑定、用「总部」二字替换校区列（`users-tab.tsx:227`）→ 界面上 14 人看着一样，掩盖了校区差异。
>   根因：`orgMembershipWhere` 分支②「游离用户」只判校区（none 归属 org 的校区），把「已绑 HQ 但零校区」误判成游离新账号 → 泄漏进每个加盟商候选 + 同理放过跨租户授权（加盟商 A 的零校区 owner 进加盟商 B 候选）。
> 决策（用户拍板）：方案 1——分支② 叠加「无任何 UserOrganization 绑定」，只有真·空账号才算游离。

### 实施清单
- [x] 1. 核心：`user-organization.service.ts:orgMembershipWhere` 分支② 改为 `AND[ 无归属org校区, userOrganizations:{none:{}} ]`（前后端单一来源：候选过滤 GET /api/users?simple + POST /api/user-organizations 硬校验共用）。
- [x] 2. 验证脚本 `verify-userorg-floating-fix-dev.mjs`：A=零校区+hq_admin（吕金鉴同构）/ B=零校区无UO（真游离，先挂校区合法建再 SQL 清空）；断言候选过滤 A 挡 B 留 + POST 授权 A 拒 B 放 + 端到端真实吕金鉴不在武汉中南候选。
- [x] 3. tsc 0 错 + dev 重启 build + 验证 **9/9 全绿**。
- [x] 4. prod 只读核对：5 加盟商 org（含武汉中南），但 **0 个零校区 HQ 成员** → prod 当前无泄漏现象，修复为防御性加固（对现有候选结果零变化）。
- [x] 5. prod 部署（ssh-deploy，纯代码、无 migration/无回填，2026-06-15 完成）+ 端到端验证 `verify-userorg-floating-fix-prod.mjs` **8/8 全绿**（吕金鉴同构号被挡出候选 + POST 授权被拒 + 逃生口保留 + 测试号彻底清理）。

## 2026-06-15（后续）：编辑用户弹窗补齐「隶属总部」（新增有、编辑没有）

> 触发：用户截图反馈——新增用户弹窗在超管角色下有「隶属总部」勾选框，编辑用户弹窗没有（被 `!editingUser` 条件挡掉）。
> 调研结论：上午专题只接通了 POST 链路（createUser 挂 HQ + POST 路由守卫），**PUT 链路是空的**——updateUser 不接受 hqScopeRole（仅角色降级时自动收回），PUT 路由也无校验。要让编辑态可增/删须前后端三处联动。
> 决策（AskUserQuestion）：方案 A——编辑态完整支持增/删。
> 关键：scopeRoles 每隔 DB_CHECK_INTERVAL 从 DB 自动刷新（auth.ts:101），改 HQ 归属不必强制重新登录。

### 实施清单（✅ dev 全部完成，prod 待用户确认部署）
- [x] 1. 前端 `user-form-dialog.tsx`：① 编辑态从 `editingUser.userOrganizations` 回显 `belongToHq`（HQ + scopeRole=hq_admin）；② 超管分支显示框的条件去掉 `!editingUser`；③ handleSubmit 的 PUT 分支发 `hqScopeRole = belongToHq ? "hq_admin" : null`（null=收回）。
- [x] 2. PUT 路由 `api/users/route.ts` handlePut：镜像 POST 守卫——`"hqScopeRole" in data` 时仅 super_admin 可变更，非 null 时白名单校验。
- [x] 3. service `updateUser`：解构出 `hqScopeRole`，在角色更新块后显式同步（undefined=不碰；字符串=校验白名单+主角色匹配后 upsert；null=收回受治理 HQ 提权身份）。排在自动收回之后让显式意图覆盖；主角色用 tx 内查 DB 最新值校验。与 createUser 守卫对称。
- [x] 4. 验证：tsc 0 错 + `verify-hq-belonging-edit-dev.mjs` round-trip **13/13 全绿**（挂 hq_admin / 列表回显 / null 收回 / 不误伤主角色 / 幂等 / sales+hq_admin 被 service 拒+整体回滚 / 非法值被路由拒 / hq_finance 保全回归）+ 截图编辑弹窗：隶属总部框已显示且对总部超管杨乐盈预勾选。
- [x] 5. **Codex stop-time 复审修复（误删 HQ 财务身份）**：`null`(取消勾选) 分支原用 `scopeRole IN (hq_admin,hq_finance)` 删除 → super_admin+hq_finance 用户编辑保存时（belongToHq 回显为 false，因只看 hq_admin）会连带误删 hq_finance。根因=勾选框语义仅治理 hq_admin，却越权删了由「组织成员管理」页治理的 hq_finance/hq_bd。改为 `null` **只删 hq_admin**。补回归断言 Step7（挂 hq_finance → 模拟无关保存发 null → 断言 hq_finance 完好）。
- **prod 部署**：纯代码改动，无 migration/无数据回填，跟随下次 ssh-deploy 即可。

## 2026-06-15：总部机构归属正名（总部员工隶属 HQ + 界面显示「总部」）

> 触发：用户反馈——旧系统总部(dept=100)迁移来的 8 名员工，因无「总部」校区实体，被设成「管理全部直营校区」，不符合「有总部这个真实机构」的现实。
> 调研结论：总部机构在 **Organization 层早已存在**（code=HQ「本乐戏剧教育总部」），缺的是把员工显式「挂」到总部 + 界面正名。`UserOrganization{scopeRole}` 这套机构归属建模已接入运行时（auth.ts/permissions.ts），但 `02h_hq_staff` 迁移时漏挂。
> 决策（AskUserQuestion ×2）：方案 A（挂总部+界面显示）+ 入口形态 1（新增表单加开关）+ **3 个 campus_admin 提权为总部超管**。
> 关键技术坑：现有 hq_admin/hq_finance/hq_bd 任一都会触发 orgScopeAll；且 getDataScope 只认主角色不认 scopeRole → 要真正「等同超管看全公司」，3 人主角色须升 super_admin（光挂 hq_admin 会半提权）。
> 迁移规则定调：**总部在职员工一律 = 总部超管（super_admin + UserOrganization{HQ,hq_admin} + 全部直营 UserCampus）**，使按铁律重迁可复现本次决策。

### 实施清单（✅ dev 全部完成，prod 待用户确认部署）
- [x] 1. 迁移根因：改 `02h_hq_staff.ts` —— 角色统一 super_admin（删 campus_admin 分支+移除存量 campus_admin role）+ 挂 `UserOrganization{HQ,hq_admin}` + 门禁校验。编排器 migrate-all.ts 已自动调用 02h，改完即「未来重迁生效」。
- [x] 2. 存量修复：dev 跑 `02h --apply` 自愈 **15 人**（旧库 dept=100 在职全量，非只截图 8 人；其中 5 个旧库普通岗升 super_admin）。只读断言：15 hq_admin / 0 残留 campus_admin。
- [x] 3. 后端：`createUser` 支持 `hqScopeRole` 挂 UserOrganization；`queryUsers` include userOrganizations；POST /api/users 守卫「仅 super_admin 可设隶属总部」+ 白名单值。
- [x] 4. 前端：`user-form-dialog` 选 super_admin 时显示「☑ 隶属总部」开关；`users-tab` 管理校区列检测隶属总部→显示「总部」徽标；`settings-types.UserRow` 加 userOrganizations。
- [x] 5. 验证：`verify-hq-belonging-dev.mjs` round-trip **10/10** 全绿 + tsc 0 错 + 截图确认「总部」徽标。**prod 待用户确认后跑 `02h --prod --apply` + ssh-deploy。**
- [x] 6. **Codex stop-time 修复 R1（提权防线）**：原守卫只查「操作者 super_admin」+ 值白名单，漏查被创建账号主角色 → 绕过前端 POST `{roleIds:[sales],hqScopeRole:hq_admin}` 造错位提权账号。补 createUser **角色匹配守卫** + updateUser **降级自动收回** UserOrg{HQ}（对称封堵）。
- [x] 7. **Codex stop-time 修复 R2（值白名单下沉）**：service 只对已知值做角色匹配、值白名单只在路由层 → 绕过路由的调用方可写未白名单 scopeRole。抽 `HQ_SCOPE_ROLE_REQUIRED_ROLES` 单一常量(key=白名单/value=要求主角色)，createUser `!required→throw` + updateUser 收回 + route 早拦三处共用。验证升级 **11/11**（Step8/9 由 service 抛出精确文案证兜底可达）。lessons #304 补「写入守卫要对称 + 值白名单下沉」。
- [x] 8. **机构成员角色「编辑」功能（用户新需求）**：成员管理页操作列加「编辑」→ 弹窗改 scopeRole（HQ + 加盟商；复用 form-dialog `editingMember` 模式，user/org 锁定）。后端新增 `updateUserOrganization` + `PUT /api/user-organizations`。**发现第三条写入路径**：createUserOrganization 之前无主角色守卫 → 新增成员能把 HQ 内 sales 挂 hq_admin（提权后门）。把约束常量抽到 `src/lib/hq-scope-roles.ts`，**新增成员 + 编辑成员**都校验主角色匹配（堵后门）；hq_bd/franchisee_* 正交自由改；HQ.hq_admin 最后一条保护。`verify-userorg-edit-dev.mjs` 7/7（新增守卫/新增正交/编辑守卫×2/编辑成功+DB+恢复）+ 截图确认编辑弹窗。**加盟商路径**：dev 仅 HQ org（org=1）无法 e2e，代码对 franchisee_* 通用（同 service/UI）。tsc 0 错。
- [x] 9. **离职用户残留机构成员身份修复（用户报 bug）**：赖逸阳Nick 已离职(deletedAt)却仍显示为总部 hq_admin 成员（第四类清理点=「删账号的出口」）。根因=offboard 离职只设 deletedAt/解绑微信、**不清 UserOrganization**。三处修：① offboard 加 `deleteMany UserOrganization`（根因，离职=撤销机构成员+收回 hq_* 提权）② listUserOrganizations 加 `user.deletedAt=null` 过滤（兜底）③ 存量清理已离职用户残留 UserOrg（dev 删 Nick 1 条；prod 部署时同步执行 `DELETE FROM user_organizations WHERE userId IN (SELECT id FROM users WHERE deletedAt IS NOT NULL)`）。`verify-offboard-userorg-dev.mjs` 5/5 + 截图 Nick 出现 0 次。lessons #304 补「离职/软删要清 scopeRole」。

> 关键发现（实施中）：旧库 dept=100 在职总部员工实为 **15 人**（截图仅分页显示 8 个），统一为总部超管符合「按 dept 全量」语义。
> 技术坑沉淀：① campus_admin 挂任一 hq_*(hq_admin/hq_finance/hq_bd) 都会触发 orgScopeAll=true + getEffectiveRoles 投影提权；② getDataScope 只认主角色不认 scopeRole → 要真正「等同超管看全公司」必须升 user_role=super_admin（光挂 hq_admin 是半提权：能进页但数据被 campus 过滤锁死）；③ orgIds 同时来自 userOrganizations + userCampuses.campus.organizationId（auth.ts:58-62）。

## 2026-06-14：从零重置 + 重新部署 Runbook（第二轮试迁移前）

> 触发：用户要「从头开始部署（重置 DB + 七牛数据）+ 所有 .env 敏感数据重置（给生成方法/模版）」，独立文件夹交付。
> 拍板（AskUserQuestion）：范围=**prod 为主，dev 随后镜像同步**；交付物=**Runbook + 自动密钥生成脚本 + 可填充模版**；第三方密钥=**沿用现有，仅轮换可自动生成的 6 个**。
>
> ✅ **完成（纯文档+脚本，零业务代码改动）**：新增独立文件夹 `docs/fresh-start-reset/`：
> - `README.md` 主 Runbook（2-phase：销毁数据卷轮换 POSTGRES_PASSWORD → `ssh-deploy --skip-seed` → db-reset）
> - `gen-secrets.sh`（--merge/--template/--print 三模式，URL-safe 强随机，规避连接串裸插 base64 的 `/+=` bug）
> - `env.production.local.template`（结构对齐 .env.production，auto 键标 [AUTO]，第三方留占位）
> - `CHECKLIST.md`（逐项打勾）
>
> 关键技术发现：① compose 把 PG/Redis 密码裸插进 URL → 必须 URL-safe（现有模板写 base64 是潜在 bug）；② POSTGRES_PASSWORD 只在空卷初始化生效 → 真轮换须销毁 `postgres_data_prod` 卷，但保留 `caddy_data`（LE 证书）；③ `ems_app` role 由迁移 20260520210100 建、空卷 migrate deploy 可重建；④ seed-prod 空库建 admin 须传 ADMIN_INITIAL_PASSWORD（db-reset 第 7 步交互无回显）。
> 验证：gen-secrets.sh 实测 bash -n + print/template/merge 三模式全绿（URL-safe 校验 / 仅动 6 键 / 第三方保留 / 输出被 gitignore 命中 / 模版脚本本身可提交）。
> ⚠️ **本 Runbook 仅产出，未实际执行重置**——待用户启动第二轮试迁移时按 README §0 速览照做。

### 🚀 执行清单（2026-06-14 启动第二轮试迁移 · 照 CHECKLIST 逐项打勾）

> 拍板：**A 硬重置 prod 确认** / **B 分工**：Claude 驱动可脚本化+验证（每个销毁/改 VPS 步骤前停下等确认）；用户负责 `db-reset` 交互三连 + Google 密码管理器存档。
> ⚙️ 执行环境坑（本轮发现）：本机 `ssh` 被包成 `_kaku_wrapped_ssh`（仅交互式终端加载）→ Claude 的 Bash 工具里裸 `ssh`/`scp` 失效，须 `command /usr/bin/ssh`；`deploy.sh` 自带 bash shebang、内部裸 `ssh -p`（deploy.sh:334）不受影响，可由 Claude 代跑。
> ⚠️ 安全关口（本轮发现）：本地明文/.enc=Jun12 03:05，但 VPS 现行 .env=Jun12 15:03（晚 12h）→ **merge 基准必须是 VPS 现行版**，不能直接 decrypt 本地 .enc（防 lessons #168 丢密钥）。

**前置（§4）**
- [x] 本地工具 openssl/docker/node/sops/age 就绪（3.6.1 / 29 / v22.16 / 3.13.1 / 1.3.1）
- [x] ssh 可达 + 六容器 healthy
- [x] age 私钥在位
- [x] 双保险备份 prod DB → `ems-pre-fresh-20260614-165050.sql.gz`（23M，705594 行）
- [x] 备份本地现有明文（`.bak.20260614-045239`）+ diff「VPS 现行」vs「本地 .enc」：KEY 集合一致，仅 AUTH_SECRET/MEILI_MASTER_KEY/POSTGRES_PASSWORD 滞后 → 定 **base=VPS 现行版**（已补进 README §5.2 / CHECKLIST）

**Phase 1：轮换密钥 + 销毁卷（§5–§7.2）**
- [x] 以 VPS 现行版为 base `gen-secrets --merge` 轮换 6 个密钥（恰 6 行变化 / 全 URL-safe / 第三方未动）
- [x] `diff` 核对仅 6 行变化
- [x] `mv .new → .env.production.local`（43 KEY）
- [x] 🔐 6 个新密钥存 Google 密码管理器（用户已存）
- [x] scp 新 `.env` 到 VPS + chmod 600 + stat 验 600（md5 本地==VPS `e35fae9…`）
- [x] ⚠️ `docker compose down`（不带 `-v`）—— 6 容器全停 + network 移除
- [x] ⚠️ `docker volume rm` 销毁 3 数据卷成功；仅剩 `ems_caddy_config` / `ems_caddy_data` ✅
- [x] `npx tsc --noEmit`（PASS）+ `ssh-deploy --skip-seed`：镜像 480MB 传 VPS + migrate 重建 ems_app + 门禁 1/2 prisma 查 DB ✅ + 门禁 2/2 30s 窗口 0 条 Authentication failed ✅ + 跳过 seed ✅ 🎉

**Phase 2：重置数据 + 七牛 + 种子（§7.3–§7.4）**
- [~] `db-reset` 首跑：前 6 步全过（备份/七牛 wipe=0/migrate reset/meili/redis/seed 同步），**步骤7 seed 失败** — 根因 `deploy.sh:703` 裸 `${admin_pw}` 经「本地双引号→ssh→远端 shell」两层解析，被含空格/特殊字符的密码破坏（`980519: command not found`）。prod 当时状态：85 表 + 七牛0 + Meili/Redis 清 + 容器内 seed 就绪 + **无 admin/基础数据**
- [x] 🐛 修复 `deploy.sh:703` → base64 中转传密码（bash -n ✅ + 恶意密码 round-trip ✅ + b64 字符集安全 ✅）
- [x] **重跑** `db-reset` ✅：seed 干净跑完；独立验证 users=1(admin/bcrypt60/status=1/must_change=f) roles=6 policies=11 orgs=1 courses=2 skus=18 syscfg=3
- [ ] 🔐 admin 密码存 Google 密码管理器（用户）
- [x] `encrypt` ✅（.enc 解密 KEY md5 == 本地 .env，含修复 3 个滞后密钥）
- [ ] commit `.enc`（+ deploy.sh 修复 + 本次文档）← 待用户定 commit 策略

**验收 + 迁移（§8）**
- [x] smoke 登录：admin 新密码登录 https://ems.ben-le.cn 成功 ✅（完整业务 smoke 并入迁移流程）
- [x] `status` 六容器 Healthy ✅
- [ ] commit `.enc` + deploy.sh 修复 + 文档 ← 用户暂缓（密钥已在 .enc + 密码管理器）
- [ ] 第二轮试迁移 + `verify-migrate-*` 逐 phase 全绿 ← **当前推进**

**收尾（§9–§11）**
- [ ] dev 从 prod 镜像同步（如需）
- [ ] 本地明文 `.env.production.local` 处理（保留 / shred）
- [ ] 完成判据 README §11 逐项确认

---

## 2026-06-14：第二轮试迁移（dev 彩排 → prod · 迭代找方法 + 驱动开发）

> 数据源：`LEGACY_DB_*`（阿里云 MySQL 只读镜像 = 最新切片，用户确认）。流程拍板：**dev 单校区114 → dev 全量 → prod 全量**。
> 基线：prod=空业务+基础数据+字典9671+admin；dev=第一轮旧数据需先回干净态。字典 UI 单源（prod 已导入 9671）。

**Phase A：dev 回到 prod 干净镜像**（fresh-start §9）✅
- [x] pg_dump 干净 prod（388K/16140行/含字典）→ /tmp/prod-mirror.sql.gz
- [x] dev DROP SCHEMA（87 对象）+ import
- [x] dev set-ems-app-password + 补 ems_app GRANT（--no-acl 丢失，migration 原语句幂等补回）+ restart
- [x] 验证 dev = orgs1/campuses0/字典9671/orders0/users1/roles6 + ems_app SET ROLE 见 roles=6

**Phase B：dev 单校区 114（珠峰模板）试迁移**
- [x] `migrate-campus --dept=114 --list`：连旧库正常，15 阶段计划，06_products 安全跳过
- [~] `migrate-campus --dept=114 --apply` 调试中，迭代发现 2 个「从头迁移」前置（正是用户要的"找方法"）：
  - **发现①**：`_idmap` 第一轮残留 → campusId 指向重置前旧 id，`tx.campus.update` 找不到记录 → **从头迁移 = 库重置 + idmap 重置配套**。已 /tmp 备份并清空 _idmap
  - **发现②**：清 idmap 后 06_products（平台 catalog）idmap 也没了 → 05_orders/08a/08f 阻断。**catalog 双存架构**（`seed-*` 固定 id 给 UI / 迁移 cuid catalog 承载旧订单，见 course-catalog.cjs:14-16）→ 从头迁移第一个校区须加 `--include-products` 重建迁移 cuid catalog + idmap
  - 重跑命令：`--apply --include-products`
- [x] `migrate-campus --dept=114 --apply --include-products`：**16 阶段全绿**（含 05_orders 11.7s / 08e 考勤 34209），编排器内置对账门禁全过
- [x] `verify-migrate-phase1~8` 逐个核对：**113/0 全绿**（p1=13 p2=10 p3=9 p3b=12 p3c=5 p4=15 p5=14 p5b=16 p8=19）
- [x] **发现③ + 修复**：verify-phase4 断言 `name==="英文戏剧课程"` 过时（catalog 双存 2026-06-02 给迁移课程加了「【历史】」前缀，verify 2026-05-31 早于改造没跟上）→ 改 `endsWith` 兼容。迁移数据本身正确
- [x] ✅ **Phase B 完成**：16 迁移阶段 + 113 verify 全绿。lessons #300 沉淀 3 个「从头迁移」前置

**Phase C：dev 全量 15 校区**（114 通过后）
- [x] `migrate-all --list`：catalog 已建复用（不重建）；114 首迁(已完成) + 14 校区续迁（9 直营 HQ + 5 加盟）
- [~] `migrate-all` dev 全量（分段续跑应对偶发瞬断）：
  - 114 ✅（Phase B）+ 113 ✅（01-08a 主跑 + 08b 旧库 `Connection lost` 瞬断 → `--from=08b` 续跑一次即过，08e 考勤 119317 → **确认偶发瞬态非系统性**，lessons #264 同类）
  - `--from-dept=115 --apply` 续 115-127（13 校区）+ sweep：**15 校区全迁入** + sweep（15 dept×3 阶段借读补迁）全绿。**115-127 + 45 次 sweep spawn 零瞬断** → 确认 113 那次孤立偶发，不需根治连接重试（数据驱动，避免过度工程）
- [x] 加盟 6 dept `p3_tenant_isolation` 验隔离：**全 6 通过**（双向不可见，探针回滚零残留，HQ 21433 可见）。**修复④**：p3 探针用真实 orgCode 建 org，第二轮加盟 org 已迁入 → unique(code) 冲突 → 探针改临时 code 前缀 `__P3_PROBE_`
- [x] verify 全量 + 数据量核对：**全绿**。verify-phase1-5b 8/8（**修复③** phase4 endsWith + **修复⑤** phase2 共享员工豁免）+ phase8 抽样 5 校区 19/0 + 全局量合理（6 org / 15 校区 / 23507 生 / 21469 单 / 1873 班 / 378217 考勤）
- [x] ✅ **Phase C 完成**：dev 全量 15 校区迁移 + 全验证通过。5 个迭代发现（①idmap 重置 ②catalog --include-products ③phase4 前缀 ④p3 探针 code ⑤phase2 共享员工），全是「为单校区/单轮写的工具，全量后假设失效」

**Phase D：prod 全量**（dev 全绿后）
- [ ] 开隧道 + `PROD_DIRECT_URL`（凭证不入 history）
- [ ] `migrate-campus --dept=N --prod --apply`（首阶段自动 pg_dump）
- [ ] verify prod + 加盟隔离


## 2026-06-14：公共签约页打磨（C 端电子签约）— taste-skill（重度）

> 触发：用户用 taste-skill（redesign-existing-projects + minimalist-ui）打磨「公共签约页」。
> 拍板（AskUserQuestion）：强度=**重度**（视觉打磨 + 结构去重）；配色=**沿用品牌 token**（teal/slate，只取 minimalist 留白/扁平/数字等宽方法论，不套暖色）；动效=**加克制动效**（staggered 淡入 + active scale + prefers-reduced-motion 兜底）。
> 范围：`src/app/(public)/sign/**` + `globals.css` 动效 token + `(public)/layout.tsx` 背景。纯视觉/结构，零业务逻辑。
>
> ✅ **完成（dev 验证全绿，改动未提交）**：新增 `sign/_components/`（signature-pad / use-sign-form / sign-form / sign-states / sign-shell）+ 两 page 瘦身（~390→~210 行）+ 删两份重复 signature-pad + globals 动效 token + layout 背景走 token。tsc 0 错；红线回归 `verify-sign-feedback` **10/10**、打磨 `verify-sign-polish` **13/13**；截图 `/tmp/sign-polish-order.png` 确认品牌头/卡片/tabular/staggered 动效。

### 🚫 红线（lessons #293，绝不破坏）
- onInvalid + 字段 id 锚点（parentName/parentIdNo/parentMobile/parentRelation/signatureData/studentGender）
- gender 编码转码（DB 1男2女→表单 0女1男）留各页 prefill
- RHF register/setValue/watch 绑定 + SignaturePad onSignatureChange 契约
- 数据 fetch / API / RLS bypass 不动

### 结构去重（重度核心）—— sign/_components/
- [ ] signature-pad.tsx —— 合并两份完全重复 + 打磨（border-input、品牌占位、清除重写按钮），canvas 逻辑原样
- [ ] use-sign-form.ts —— 封装 useForm(defaultValues) + onInvalid（id 锚点滚动）+ handleSignature
- [ ] sign-form.tsx —— 公共表单（监护人卡+学员卡+签名卡+提交+声明），id 锚点原样保留
- [ ] sign-states.tsx —— SignLoading(skeleton) / SignNotFound / SignSuccess
- [ ] sign-shell.tsx —— 品牌头 + max-w 容器 + staggered 进场包裹

### 改写 / 删除
- [ ] [id]/page.tsx 瘦身：fetch + gender 转码 prefill + 只读「合同信息」卡 + <SignForm/>
- [ ] order/[orderId]/page.tsx 瘦身：fetch + prefill + 只读「课程信息」卡 + <SignForm/>
- [ ] 删 [id]/signature-pad.tsx + order/[orderId]/signature-pad.tsx（引用面仅各自 page，移动安全）

### 视觉打磨（沿用品牌 token）
- [ ] 配色：text-gray-*→text-muted-foreground；bg-gray-50→bg-muted；border-gray-300→border-input；text-green-500→品牌青绿成功态；text-red-500→text-destructive
- [ ] 数字 .tabular：金额/课时/合计/合同编号
- [ ] 品牌头：图标品牌青绿圆底 + 标题 text-xl（中文 tracking-normal）+ 公司名 muted
- [ ] 三态状态页：skeleton loading / 品牌化失效页 / 完成感成功页

### 动效（globals.css 新增，纯增量）
- [ ] keyframes sign-fade-up + @utility animate-fade-up + @media prefers-reduced-motion 禁用
- [ ] 卡片 staggered（animation-delay 由 --index 驱动）
- [ ] 签约按钮 active:scale-[0.98]（局部 className，不动全站 Button）

### 验证
- [ ] tsc 0 错 + docker restart app-claude（铁律 #294：dev 改代码须 restart 触发 build，禁主机另跑 next build）
- [ ] verify-sign-polish-dev.mjs：id 锚点在 / onInvalid toast+滚动 / gender=2女预填 / 签名提交成功 / 无裸 gray-green-red class / 数字 tabular / skeleton loading

---

## 2026-06-13：UI 细节打磨（圆角统一 / 卡片阴影间距 / 表格密度）— taste-skill

> 触发：用户用 taste-skill（redesign-existing-projects + minimalist-ui）做视觉品味打磨。方法论：保技术栈、零重写、token 驱动、小步可审。
> 拍板（AskUserQuestion）：圆角=柔和 0.625rem 三级层级；阴影=克制 shadow-sm + 冷灰 tint；表格=表头浅灰底 + 紧凑行高 + 外框圆角对齐 Card；范围=最深。

### 已完成（全部 dev 验证通过）✅
- **globals.css**：`--radius` 0.5→0.625rem + `@theme` 派生标度 `--radius-sm/md/lg/xl`=6/8/10/14px（此前 rounded-* 与 token 脱钩）+ 冷灰 tint 阴影 token `--shadow-xs/sm/md/lg/xl`（slate hsl 222 47% 11%，alpha 0.05~0.16）。
- **card.tsx**：`rounded-xl`→`rounded-lg` + `shadow`→`shadow-sm` + Header/Content/Footer `p-6`→`p-5`。
- **table.tsx**：TableHeader `bg-background`→`bg-muted`（与表体分层）。
- **button/badge/tabs.tsx**：裸 `shadow`→`shadow-sm`（吃 tint，与 input 齐）。
- **三级圆角层级**：容器(Card/Dialog/表格外框)=lg10 > 控件(Button/Input/Badge/Tabs)=md8 > 微元(Checkbox/菜单项)=sm6。
- **48 个表格外框统一**：手写 `rounded-md border` 包 `<Table>` 的 → `rounded-lg border`（对齐 Card 容器层）。
- **页面级 gap 巡检**：结论=无需改动（非 gap-4 网格几乎全是表单字段网格 grid-cols-2 gap-2，合理紧凑密度；首页 widget 已全 gap-4）。

### Codex stop-time review 三轮回归修复 ✅
- **R1 灰表头漏圆角方角**：`bg-muted` 表头在无裁剪的 6 个外框（2 报表 ReportDataTable/compare-table + 4 settings 短表）左上/右上露灰方角（子背景不受父 border-radius 裁剪）。其余 42 个本就带 `overflow-y-auto` 裁剪正常。
- **R2 误用 overflow-hidden 破坏 sticky**：hidden 建立滚动容器、捕获 sticky 表头致其随页滚走。
- **R3 overflow-clip 又有横向裁剪风险**：clip 双轴裁剪，宽报表（finance 17 列 / campus-matrix 多列）会被切列且无横向滚动。
- **最终解（收敛到全站成熟范式）**：6 外框统一 `overflow-y-auto` + `style maxHeight: calc(100vh-300px)`（= data-table.tsx 既有范式）。一举满足三者：裁圆角 ✓ + sticky 在滚动盒内吸顶 ✓ + 宽表横向滚动不丢列 ✓。**关键认知**：单层外框无法同时{裁圆角+视口吸顶+横向滚动}（横向滚动必须有滚动容器、滚动容器捕获 sticky）；唯一同时满足的是「滚动盒 + max-height」让 sticky 在盒内吸顶。lessons #291 沉淀。

### 验证脚本
- `scripts/verify-taste-polish-dev.mjs` 12/12：圆角 6/8/10/14px、shadow-sm 冷灰 tint(15,23,41,.05)、Card 10px、表头 muted、外框 10px、Button 8px。
- `scripts/verify-table-corner-clip-dev.mjs`：合成范式 5 断言（overflowY/X=auto + sticky 盒内 delta=1px + 宽表 scrollWidth>clientWidth 可滚 + scrollLeft=80）+ 真实报表表格 maxH=600/radius10/灰表头。
- 截图：/tmp/taste-home.png、/tmp/clip3-campus-matrix.png（7 列完整 + 圆角干净 + 灰表头分层）。

### 改动面
- `globals.css` token + 8 基元/组件 + 48 表格外框统一 + 6 外框裁剪范式 = **约 60 文件，纯 className/token/style，零业务逻辑**。改动**未提交**。

### backlog（v2 之后仍待推进，可选）
- 字体（Noto Sans SC + Nunito + tabular-nums）/ 暗色模式 / 公共签约页观感 / 表格外框收敛到共享 DataTable 组件（消除两套写法）。

### 导航 IA（Option B 静态编辑式分组）— 2026-06-13 ✅ 已实施并验证
> 用户 AskUserQuestion 拍板 = **B**（浓郁深色侧栏否决 + 折叠交互搁置，二者均不做）。完整实施规划见 `tasks/plan_ui_ux_upgrade.md` §导航 IA 实施规划。
- 现状：`sidebar.tsx` 14 项纯平铺；分组只对 super_admin(14)/campus_admin(~10) 有收益，须对稀疏角色自动退化（0 项不渲染 / 1 项隐段标 / ≥2 才显段标）。
- 方案：flat→grouped 数据结构（5 簇：首页 / 招生获客 / 交易财务 / 教务 / 系统）+ 编辑式段标（11px·tracking·muted·非交互·纯留白无盒子）；复用现有权限过滤；附带 active/hover/focus/徽标微观精修。
- 出范围：Phosphor 图标库 / 字体 / 暗色（各自独立条目）。验证：`scripts/verify-nav-ia-dev.mjs`（多角色退化断言）+ `docker restart app-claude` 重建 + tsc。
- ✅ **已实施并验证**：抽 `src/lib/nav-config.ts` 纯模块（退化函数）+ 重构 `sidebar.tsx` 分组渲染 + 微观精修（hover duration-200 / focus ring）。`docker restart app-claude` 重建 + `npx tsx scripts/verify-nav-ia-dev.mjs` **23/23 全绿**（Part A 退化纯逻辑 14 + Part B admin DOM 9）+ tsc 0 错 + 截图 `/tmp/nav-ia-admin.png`。改动未提交。

---

## 2026-06-12：孤儿 ClassHour courseId 回填（方案 A，用户已拍板）

### 背景
- 症状：学生管理显示张颜麟 136 节，补课管理「剩余课时」却 0（不足）。
- 根因：`06m_class_hours.ts` 迁移时 courseId 继承自命中的 orderItem（命中率 ~78.5%），未命中的课时账户落成 `courseId=NULL` 孤儿行；补课/考勤/退费等所有按 `studentId+courseId` 查余额的入口看不到。
- 影响面（prod 实测）：2798 条孤儿行 / 2293 学生 / 97217 节余额；考勤 `Balance.deduct` 带 `allowPartial:true` 会对这批学生**静默扣 0 课时**。

### 回填映射规则（优先级从高到低）
1. **courseTag 经验映射**：用非孤儿行统计每个 courseTag 实际指向的 courseId，一致率 ≥95% 才采纳。prod 实测 54 tag 中 51 个 100% 一致（course3/5/7 不达标排除），可覆盖 1647 条带 tag 孤儿行。
2. **学生在读班级归属**：courseTag 为空的孤儿行（1151 条），看该学生 ClassStudent(status=1) 班级的 distinct courseId，唯一则采纳。
3. **兜底人工清单**：以上都判不了的输出明细报表，人工评估。

### 步骤
- [x] prod SQL 验证规则 1 一致率（51/54 tag 100% 一致）
- [x] 写补丁脚本 `scripts/migrate-legacy/patch_backfill_classhour_courseid.ts`（dry-run 默认 / --apply / --prod）
- [x] dev dry-run + apply：7181/7988 回填，`verify-orphan-classhour-backfill-dev.mjs` 7/7 全绿（remainPeriods 0→136）
- [x] prod dry-run（与 dev 完全一致）→ apply（自动 pg_dump 快照 premig_patch_backfill_classhour_courseid_d114_2026-06-13）
- [x] prod 验证：`verify-orphan-classhour-backfill-prod.mjs` 7/7 全绿；孤儿行剩 807 条=人工清单（有余额 322 条/6965 节，CSV: `scripts/migrate-legacy/_data/orphan_classhour_manual_prod.csv`）
- [x] lessons #284 沉淀（迁移外键命中率缺口必须当期闭环）
- [x] ~~807 条人工清单待人工评估~~ → 升级为「人工核验体系重规划」，见下

## 2026-06-12：迁移人工核验体系重规划（批次 1+2，用户已拍板）
> 方案详见 `tasks/plan_migration_review_system.md`。根因：旧库 `student_class_hour.course_id`+`root_category_id` 真值键 06m 没用；807 条人工清单本不该存在且全是 cuid 人没法用。
- [x] W3 通用核验物 lib（`lib/review.ts`：enrichStudents/Orders/Classes + writeWorklist + REGISTRY.md 登记簿；_review/ 已 gitignore 防 PII 入库）
- [x] W1 修 06m 根因：解析链 ①orderItem ②spuMap ③root_category 四桶 ④worklist；d114 dev 重迁验证 ①1539 ②22 ③398 ④**0**
- [x] W2 patch v2（旧库真值对账取代 v1 经验映射）：dev+prod 各「一致 28194 / 回填 807 / 校正 280 / 未解析 0」；校正明细 `_review/patch_classhour_corrections.{dev,prod}.csv`；旧 cuid 清单已删
- [x] W4 盘点报告 `tasks/review_migration_silent_drops.md`：**炸出 P0——05_orders 256 笔跨校区订单漏迁（¥105.9万），per-dept studentMap 与 08f 同根**；03/04/08 残留全是快照后增量漂移（正式切换需冻结+重跑 SOP）；05 订单项 0 丢失；07 家长 prod 未跑是等微信路线拍板
- [x] 验证：dev+prod verify 各 7/7 全绿（孤儿=0、张颜麟 136 不回归）
- [x] lessons #285 沉淀
- [x] **R1（P0）已完成（2026-06-12 dev+prod）**：05_orders global studentMap 兜底（正常模式也生效）+ `--orphans-only`；8 校区补迁 256 单（217 已支付 ¥80.3万 + 39 待支付）/362 项/320 期/162 合同 + 06_payments 重跑（违例 0）+ `patch_link_classhour_orders` 回链 230 条 + 08f orphans-only 回填 201 期。终验：跨校区残留 0/0、已支付缺 Payment=0、金额不变量=0
- [x] **R3 完成（2026-06-12 dev 彩排全绿）**：`lib/review.ts`（writeWorklist + enrich + REGISTRY 登记簿）铺到 02（noRole worklist + --orphans-only）/04（global user 兜底 + salesRescued 统计）/05（skip_no_student worklist）；`lib/etl.ts` 加 `loadGlobalUserMap`（与 loadGlobalStudentMap 同源）。dev 验证：02 orphans 跳过 62 已迁只补 5 漏迁、05 skip worklist 人类可读（订单号/姓名/手机/已删）、REGISTRY 自动维护
- [x] **R2 完成**：`tasks/plan_migration_cutover_sop.md` 正式切换 Runbook（T-1 预跑 + T0 冻结/全链重跑/orphans-only 补迁/校验面板 gate/切流量 + 回滚预案 + 08 force-rerun 边界 + 02 漏迁补迁清单）
- [x] **02 漏迁员工补迁闭环（2026-06-12 dev+prod，用户拍板补 14 人排除 ID=1）**：`02 --orphans-only`（isHome 守卫排除 dept101 ID=1 总部账号）各 dept 补 14 人 + `patch_backfill_seller_attribution`（只填 null）回填 210 订单 sellerId（莫颖韬 206 单全归位）+ 105 线索 salesUserId。修门禁 bug（idmap.all 全量误检历史 UserCampus 缺失 → touchedUserIds 本次处理的，prod dept120 踩中）。prod 终验：sellerId=null 归 0、salesUserId=null 仅 2（ID=1 的 lead）、漏迁残留仅 ID=1（按拍板排除）。lessons #288
- [x] ID=1「本乐戏剧」dept101 总部账号按拍板排除不迁（其 87 单学生为测试号未迁、不在新库；2 条 lead salesUserId 留 null）

## 2026-06-11：支付多商户化 + 收入轮换（P1 地基 / P2 轮换）
- 详细方案见 `tasks/plan_payment_multi_merchant.md`。核心：收款账户 ⟂ 记账归属解耦；法人=Campus，轮换边界=Organization（加盟商隔离）。
- 已与用户对齐语义 + 分期（P1 地基→P2 轮换）。**待拍板凭证存储路线（sops 引用 vs 加密入库），未开工。**

## 2026-06-09：全仓彻底代码审查（分模块多轮深审）

### 范围（用户拍板）
四维度全选：安全与权限 / 资金与状态机正确性 / 架构与技术债 / 测试覆盖与验证体系。
执行方式：分模块多轮深审，每轮产出独立报告到 `tasks/review_<模块>.md`。

### 轮次计划
- [x] **R1 安全与权限基座**：完成，报告见 `tasks/review_r1_security.md`。发现 1×P1（家长作业端点 IDOR+整班隐私泄露）+ 1×P2（教师批改不校验拥有班级）+ 2×P3（upload callback 无鉴权 / mini 绑定无限流）+ 观察点（mini JWT fallback secret、7天无撤销）
- [x] **R2 资金与状态机**：完成 `tasks/review_r2_money_statemachine.md`。1×P2 真 bug（confirmRefund 退款金额双算）+ 2×P3 防御缺口（回调金额校验、回调乐观锁）。状态机整体质量最高。
- [x] **R3 教务域** + **R4 小程序 API 面**：合并报告 `tasks/review_r3_r4_teaching_mini.md`。确认 teacher-owns-class 校验未贯彻到 grade/submissions（PC+mini）；submissions 缺 userType 守卫并入 P1。
- [x] **R5 架构与技术债** + **R6 验证体系**：合并报告 `tasks/review_r5_r6_arch_tests.md`。架构健康无阻塞；验证体系有"反向越权断言"系统性盲区（越权漏洞逃过 verify 的根因）。
- [x] 汇总风险地图见下方「全仓审查汇总」。等用户拍板修复批次。

## 全仓代码审查汇总（2026-06-09）— 风险地图与修复批次

### ✅ 第一批修复完成（2026-06-09 dev 已验证，7/7 + 逻辑验证全绿）

**P1 — 家长越权 + 整班隐私泄露（已修）**
- 新增 `mini-auth.ts:assertParentOwnsStudent(ctx, studentId)` 守卫
- `wechat/mini/homeworks/route.ts`（studentId 分支）+ `.../[id]/student/[studentId]` GET/POST 加家长归属校验
- `.../[id]/submissions` 加 `userType=staff` 守卫 + owns-class
- 验证：`verify-mini-homework-authz-dev.mjs` 7/7 全绿（3 越权 403 + submissions 403 + 正向 200 + 教师 owns-class 403）

**P2 — confirmRefund 双算（已修）**
- `finance-refund.service.ts:1671` aggregate 加 `id:{not:refundId}`
- 纯逻辑验证：修复前 total=12000 误置全额退；修复后 total=8000 正确不置 ✅

**P2 — grade 缺 teacher-owns-class（已修）**
- 新增 `homework.service.ts:assertTeacherOwnsHomework(homeworkId, userId)`
- PC + mini `homeworks/[id]/grade/[studentId]` + mini submissions 都接入（非特权角色校验，失败返回 403）
- tsc 0 错

### ✅ 第二批 P3 防御加固完成（2026-06-09 dev 已验证）
- **P3-1 支付回调金额一致性校验**：handleWechat/AlipayNotify 加 amount vs payment.price 比对，不符→不推进+写 Outbox `payment.amount_mismatch` 通知财务。
  ⚠️ 验证边界：金额比对逻辑纯逻辑验证通过（支付宝元字符串→分换算 + 微信整数分），但**未做真实回调端到端**（dev 无法伪造有效微信/支付宝验签）。tsc + 代码审查 + 逻辑断言为证。
- **P3-2 回调乐观锁**：normal-path `tx.payment.update` → `updateMany({where:{id,status:{not:10}}})` + count=0 跳过，关并发双处理窗口。
- **P3-3 mini JWT fallback secret**：删 `"fallback-secret-key"` 改 `env.AUTH_SECRET`（启动期已强校验）。authz 脚本用真实 env secret 签名 200/403 正常=隐式验证。
- **P3-4 mini token 撤销复查**：withMiniAuth 加 `assertMiniUserActive`（员工 User.status=1+未删 / 家长 MemberUser.status=1），停用即 401。验证：在职 200 / 停用 401 ✅
- **P3-5 七牛回调验签**：`qiniu.ts:verifyQiniuCallback`（isQiniuCallback AK/SK 验签）+ callback 路由接入。验证：无签名/伪造签名 401 ✅
- **P3-6 binduser 限流**：新增 `lib/rate-limit.ts`（Redis 滑动窗口，fail-open）+ binduser ip+username 5次/5分钟。验证：第6次 429 ✅
- 验证脚本：`verify-p3-hardening-dev.mjs`（P3-4/5/6 + P3-1 逻辑）；`verify-mini-homework-authz-dev.mjs` 已适配 P3-4（建临时 active 家长）回归全绿。

### ✅ Codex stop-time 交叉复审补修（2026-06-09 dev 已回归全绿）
Codex 独立 diff review 发现「修复贯彻不彻底」的残留（正是 lessons #268 反模式自身复现）：
- **P1-A 家长缺 homework-class 范围校验（已补）**：`assertParentOwnsStudent` 只验"学生属于我"，没验"学生在该作业班级"→ 家长知任意 homeworkId 可读非本班作业内容 + 给孩子注入跨班提交。新增 `homework.service.ts:assertStudentInHomeworkClass`，GET/POST detail 路由接入（classStudent.status=1 校验）。
- **P1-C 取消晚到回调分支缺乐观锁（已补）**：status=30 分支也改 `updateMany({status:{notIn:[10,20]}})`+count 守卫（微信+支付宝），防重复写 OrderStatusLog/Outbox。
- **P2-E 限流 key 横向枚举（已补）**：改双桶——全局 IP 桶 20次/5min + IP+SHA256(username) 桶 5次/5min（防换 username 绕过 + username PII 不落 Redis 明文）。
- **P2-D 金额缺字段 fail-open 监控（已补）**：amount 不可解析时 console.warn 留痕，不静默。
- **未采纳**：P1-B gradeSubmission 加 class-student 校验——`update`(非 upsert)要求行已存在，P1-A 堵注入后即闭合；加 status=1 会误伤已离班学生历史作业批改。P2-F 七牛 URL 反代不一致——端点仅 log + fail-closed 安全，记观察点。
- 回归：authz 7/7 + P3 全绿，tsc 0 错。

### ⚠️ 待办（提交前/提交后）
- [ ] 统一提交（用户要求 P1+P2+P3 一起提交）
- [ ] prod 验证 + 部署（本批仅 dev；P3-1/P3-2 money 路径 prod 上线后建议构造真实小额回调 smoke）
- [x] 观察点：mini 全量 IDOR 审计 + 七牛回调反代 URL 一致性 —— 已审计完成（2026-06-11），结论见下方「观察点审计结论」。

### ✅ 观察点审计结论（2026-06-11）

**① mini 全量 IDOR 审计（28 路由全扫）— 无新增漏洞，1 个低危观察点**
- Codex 点名的 `my-classes` / `notifications`(+`[id]/read`) / `leads`(today/unfollowed/board/counts/`[id]`) 三条线**全部干净**：
  - `my-classes`：`classTeacher.findMany({ where:{ userId: ctx.userId } })` 锁本人，无法传 classId 越权。
  - `notifications` GET / `[id]/read`：owner where 强制 `userType=parent?memberUserId:userId`，`markNotificationRead` 用 `updateMany({where:{id,...owner}})` 行级闭合。
  - `leads` 全线：`assertMarketingRole` 角色守卫 + `getMiniSalesScope`（纯 sales 锁 userId）+ `getMiniOrgScope` 双源 union org 过滤；`leads/[id]` 额外 `lead.salesUserId !== salesScope → 403`。
- 其余路由复核同样到位：`approvals`/`approvals/[orderId]`（staff 守卫 + org）、`my-students`（memberUserId 锁本人）、`homework-attachments/[id]`(+annotate)（`assertTeacherOwnsAttachment`）、`schoolin/*`（`assertSchoolInSalesRole` + org scope）、`follow-ups`（`assertCampusOrgAccess` + 销售线索归属）、`upload/token`、`account-unbind`、`me/workbench`、`me/report-kpi`。
- R1 修复在位复核通过：`homeworks` 家长线（`assertParentOwnsStudent` + `assertStudentInHomeworkClass` 合取）、`submissions`/`grade`（`assertTeacherOwnsHomework`）。
- **新发现并已修复（低危横向越权）**：`homeworks/route.ts`（mini）+ `/api/homeworks`（PC）的 `classId` 教师列表分支原只走 `queryHomeworks(classId, orgScope,…)`，**缺 owns-class 校验** → 同 org 内任意非特权员工可传任意 classId 读他班作业列表（标题/内容/布置附件/学生数 `_count`，不含学生姓名/提交/成绩）。
  - **修复**：新增 `homework.service.ts:assertTeacherOwnsClass(classId, userId)`（与 `assertTeacherOwnsHomework` 同链路）；mini + PC 两端路由（lessons #268 同类端点全扫）加 `isPrivilegedForRowFilter` 分支——非特权角色须为本班教师，mini 端额外补 `userType=staff` 守卫。
  - 验证：`verify-homework-list-ownsclass-dev.mjs` 4/4 全绿（非本班教师 403 / 本班教师 200 / 特权 campus_admin 200 / 家长 403）+ 回归 `verify-mini-homework-authz-dev.mjs` 全绿 + tsc 0 错。PC 端共用同一 helper 与分支，代码对称为证。
  - **prod 已上线（2026-06-12，commit a857583）**：`verify-homework-list-ownsclass-prod.mjs` 3/3 全绿（容器内手搓 HS256 + fetch localhost，secret 不出容器：非本班教师 403 / 本班教师 200 / 特权 200）+ 七牛回调端点伪造 POST 仍 401（fail-closed 不回归）+ health 200。

**② 七牛回调反代 URL 一致性 — 已修复（防御性），但原根因判断被实测推翻**
- **当前状态无漏洞**：全仓 3 个 `generateUploadToken` 调用方（PC `upload/token` + mini `upload/token` + `upload.service.ts`）**均不传 callbackUrl** → 七牛根本不会回调 → `/api/upload/callback` 是 fail-closed 死端点；伪造 POST 走 `verifyQiniuCallback` 验签失败 401。
- **⚠️ 原根因判断纠错（实测）**：之前判断「Caddy 反代 scheme/host 漂移 → HMAC 验签恒失败」**不成立**。容器内七牛 SDK 签名/验签往返实测（`docker exec app-claude node`，AK/SK 真实）验签敏感维度：
  - `sameExact=true` / `diffHostScheme=true` / `diffPath=false` / `extraQuery=false` / `diffBody=false`
  - 即七牛 QBox 回调验签只签 **path+query(+body)，host/scheme 不参与**。Caddy `reverse_proxy app-claude:3000` 不改 path → 即便用 `nextUrl.href`，验签 path 一致也能通过。原担忧是 pattern-match 到「反代 host 漂移」常见模式，但七牛算法不签 host，前提错误。
- **修复仍保留（定位调整为防御性加固，非修 bug）**：
  - 新增可选 env `QINIU_CALLBACK_URL`（固定公网回调地址，默认空=不启用）。
  - `generateUploadToken`：callbackUrl 缺省回退到它 → **提供"启用回调"的标准配置入口**（此前无任何地方设 callbackUrl，回调功能根本无法启用）。
  - `upload/callback` 路由：验签 requestURI 用 `QINIU_CALLBACK_URL || request.nextUrl.href` → 把回调地址统一到单一来源，消除 query/未来路由前缀漂移的边界风险。
  - 当前未启用场景行为零变化；env 注释/路由注释已写明"host/scheme 不参与验签"的实测结论。
- 验证：`/tmp/qiniu-probe.cjs`（5 维度敏感性探测）+ tsc 0 错。

### 观察点（待业务确认，非漏洞）
- classes 入班 teacher 跨班权限范围
- OrderStatusLog fromStatus 硬编码（审计准确性）
- finance service >1500 行可按退费类型拆分

## 2026-06-08：补迁总部(dept 100)缺失员工

### 根因
- 旧系统 李建芬Fun(id=193) 等总部员工迁移后新库查不到。
- 迁移按校区(dept)增量做，**dept 100「本乐戏剧」总部从不在配置里**；这些人又无任何业务引用 → 没被任何已迁校区的业务并集捞进去 → 漏迁。
- **非撞号**：李建芬真实号 137****3302；新库 137****3359=苏琼琳(另一人)，仅前缀巧合。无数据被覆盖。

### 范围(用户拍板)
- dept 100 在职 16 人 - 2 个测试占位号 = 14 实人；其中 7 已存在(不动) → 真缺失 7 人补迁。
- 旧库 super_admin(5)：梁佩树/魏玲玉/徐洁芝/李建芬/李祎 → **super_admin**
- 王丽英(HCD)/杨乐盈(无) → **总部管理员** = campus_admin + 9 个 HQ 直营校区 UserCampus

### 设计验证(无副作用)
- [x] campus_admin → scope "campus" 按 campusIds 并集；挂 9 HQ 校区=跨 9 直营可见
- [x] orgIds 由所挂校区推导=[HQ]，RLS 屏蔽加盟商
- [x] super_admin 切换器走 else 看全部校区，挂 UserCampus 无害(为降级预留)
- [x] 密码沿用旧库 bcrypt $2a$ 原样；主校区=斗门珠峰(可空，仅默认)

### 步骤
- [x] 写 `02e_emit_hq_admins_sql.ts`(读旧库→幂等自守卫 SQL，role/campus 按自然键解析，dev/prod 通用)
- [x] dev 跑 + 验证：建 7 人(5 super_admin+2 campus_admin)，各 9 直营校区/0 加盟；重跑幂等；存量 David/Carrie/Lena 零触碰
- [x] prod 备份(3 表快照 premig_02e_hq_admins_20260608_142920)后跑 SQL
- [x] **prod 边界踩坑**：赖逸阳Nick 在 prod 是「离职」记录，旧守卫只排在职 → 多建一条在职重复。已删除多建记录(cmq4ty0gw7sr2naeoz28d，cascade 清子表)；守卫改为排除【任何】同名记录(含离职)，prod 重跑确认 DELETE 14/建 0 幂等
- [x] prod 最终验证：7 人角色/校区正确、李建芬(137****3302)在职可搜、0 孤儿数据、0 加盟可见
- [x] 清理临时探查脚本 + 含哈希 SQL(_sql 已 gitignore，仍删除最小化落盘)

### 遗留(独立人事决策，待用户定)
- 赖逸阳Nick(137****5270)：旧库在职(status=0)，但新库于 2026-06-06 被标记离职。若实际仍在职，应**复职现有记录**(清 deletedAt)而非新建。本次未动，保持离职态。
- 主校区统一为斗门珠峰(可空字段仅 UI 默认)，如需改可调。
- 这 7 人沿用旧库 bcrypt 密码，可正常登录；如需强制首登改密可设 mustChangePassword。

### 遗留(Codex stop-time 提的 UserOrganization — 经核实为「设计意图 vs prod 未回填」，本次不动)
- **判定**：新增 5 个 super_admin 缺 HQ `UserOrganization`，对照 **prod 真实基线无问题**——
  prod `user_organizations` 整表 0 行(M2.5 backfill 从未在 prod 执行)，存量 super_admin(吕金鉴等)也全 0 条；
  且 `auth.ts: orgScopeAll = roles.includes("super_admin") || …` 让 super_admin **不依赖** UserOrganization 即拿全 org 权限
  (RLS bypass / 加盟结算 `franchise-settlement-scope:33` / HQ 财务 `isHqFinance` / `notify-hq-finance` 收件人均按 super_admin 角色直驱)。
  → 我的新 super_admin 与存量 super_admin **能力字节级等价**，不加是对的；给 campus_admin 加 `hq_admin` 反而会赋 orgScopeAll=看全加盟，**破坏「总部管理员=看直营不看加盟」**。
- **M2.5 是什么**：加盟多租户应用层(plan_franchise.md)。`UserOrganization(userId, organizationId, scopeRole∈{hq_admin/hq_finance/hq_bd/franchisee_owner/franchisee_admin})`
  表达用户↔主体；查询 wrap `withOrgScope`；super_admin 重定义为「平台超管」、总部运营用 hq_admin。
- **将来铺开 M2.5 时的统一动作(不属本次)**：跑 `POST /api/admin/backfill-user-organization`——其查询条件
  `super_admin 角色 AND 未挂 HQ UserOrganization` 会**自动覆盖我这 5 人 + 全体存量 super_admin**，无需对补迁的人特殊处理。

### 迁移工具结构说明 + 02e 定位
- 现有工具=**按校区(dept)增量流水线**：`campus-config.ts`(配置源)→ `migrate-campus.ts`(编排器 `--dept=N`)→ 10 写库阶段(01_org_campus…06m_class_hours)+ `lib/etl.ts`(dry-run/idmap/RLS门禁/pg_dump)。全部以「一个校区」为单位。
- **02e 必须独立**：总部 dept 100 **不是校区**(org 根 parent_id=0)，campus-config 装不下、`--dept=N` 模型表达不了无校区归属的总部员工。同类一次性脚本：`repair-deleted-sellers.ts` / `07b_link_shared_staff_campus.ts` / 各 `backfill-*` admin API。**不并入统一流水线**(会扭曲 dept 语义；且这是一次性补迁非可重复阶段)。
- **02e 待向框架对齐的两点(未来真迁移)**：① 当前用「生成 SQL + psql.sh」而非框架标准的 prisma+idmap+pg_dump 路径(本次为避 prod 隧道/sops 摩擦的务实取舍)；② 未登记进 README 阶段 DAG / SOP_campus_migration。如要产品化，建议把「总部员工补迁」作为独立于校区流水线的一个登记在册的一次性步骤。


## 2026-06-07：prod 凭据泄漏彻底收口（轮换密码 + 凭据集中 + pre-commit 防护）

### 背景
- 仓库 ~115 文件硬编码真实 prod admin 密码、~130 文件含 dev 默认密码，散落 git 历史几百 commit。光改当前文件不能消除历史泄漏。
- 用户决策：① 现在轮换 prod 密码（让泄漏作废）② 不批量改存量（靠轮换 + 防护防新增）。

### 执行（已完成）
- [x] **① 轮换 prod + dev admin 密码**：生成强随机密码（base64url 24 位）→ bcrypt → psql 经 stdin 更新 passwordHash + credentialVersion+1（强制重登）。**用 bcrypt.compare 硬核验**（不信被污染的 stdout）：新密码匹配 ✅、旧默认密码作废 ✅、credentialVersion 自增。密码只存 gitignored `.env.test.local`。
  - ⚠️ 首次轮换看似成功实则未持久化（stdout 乱码误导），靠 bcrypt.compare 复核才发现 → 重做 + 核验。教训沉淀 lessons #260。
- [x] **② 凭据集中**：新建 `scripts/lib/test-creds.mjs`（先 env、后 gitignored .env.test.local，缺失报错；绝不硬编码）+ `.env.test.local.example` 模板 + `.env.test.local` 入 .gitignore。两个新 smoke 脚本接入 helper（不再 require env）。
- [x] **③ 防再入库**：`.githooks/pre-commit` + `scripts/check-secrets.mjs`（仅扫暂存新增；规则 A 拦 .env*.local 真凭据文件、规则 B 拦硬编码密码/密钥赋值，排除 process.env/选择器/模板）+ `git config core.hooksPath .githooks` + package.json `prepare` 自动启用。三场景测试全过（拦文件/拦硬编码/不误伤）。
- [x] dev + prod smoke 经 helper 新密码端到端全绿。
- 存量 240 文件字面量按用户决策保留（轮换后已是死字符串；pre-commit 仅防新增）。git 历史未清洗（轮换后旧密码已死，filter-repo 成本高收益低）。

## 2026-06-06：加盟商/总部 成员管理 用户选择器（归属过滤 + 可搜索 + HQ 校区筛选）

### 背景与根因
- 加盟商详情→成员管理→新增成员，「用户」下拉来自 `GET /api/users?simple=true`，**不带任何 org 参数** → 候选取决于「操作者」而非「被编辑主体」：super_admin（franchise:write 实际持有者）看到全公司所有在职用户（横跨总部+所有加盟商）。
- 三层缺陷：① 跨租户串号（可把加盟商 B 的人设成加盟商 A 所有者）② `createUserOrganization` 只校验 scopeRole×org.type，**完全不校验 user 归属** → API 越权 ③ simple 分支写死 `take:200` + 只 `select:{id,nickname}`（空括号 bug；总部 339 人时下拉不可用）。

### 已确认设计决策（用户拍板）
1. 候选限制为「被编辑主体自己的员工」，**前后端都改**；HQ 与加盟商同一机制。
2. 归属口径 = `UserCampus → Campus.organizationId`（多校区更全）。
3. 首个 owner 鸡生蛋 → 候选 = 该 org 员工 **∪ 尚未归属任何 org 的「游离」用户**。
4. 交互：搜索（昵称/登录名/手机号）+ **仅 HQ** 加「校区」筛选（参考系统设置→用户管理）；加盟商员工少，简单列表即可。

### 实施清单
- [x] service helper `orgMembershipWhere(organizationId)` —— 返回 OR 数组（属于该 org ∪ 游离），前后端单一来源
- [x] 后端 `GET /api/users` simple 分支扩展（向后兼容）：新增 `organizationId`（归属过滤）+ `keyword`（nickname/username/mobile LIKE）；select 补 `username`+`mobile`+`userCampuses{campus:{id,name}}`；take = keyword?50:100
- [x] 后端 `GET /api/campuses` simple 分支新增 `organizationId` 参数（HQ 校区筛选下拉数据源）
- [x] 后端 `createUserOrganization` 加归属硬校验（user 必须属于该 org 或游离），用同一 helper
- [x] 前端新组件 `_components/member-user-select.tsx`：搜索框(防抖300ms) +（HQ）校区 Select + 可滚动结果列表（昵称·登录名·手机号·校区，点选高亮）；服务端搜索
- [x] `user-organization-form-dialog.tsx`「用户」Select → MemberUserSelect，传 organizationId + orgType
- [x] dev 验证脚本 `verify-member-user-select-dev.mjs` 11/11 全绿（归属过滤/游离可见/跨租户隔离/keyword 昵称+登录名+手机号/HQ 校区筛选 18 人/归属守卫拒跨租户/游离可授权）
- [x] tsc 0 错
- [x] **prod 已上线 (2026-06-07)**：ssh-deploy exit 0 + 5 容器健康门禁通过 + ems_app 业务连接稳定 + BullMQ 日志清白 + 种子幂等；prod smoke `verify-member-user-select-prod.mjs` 4/4 全绿（字段契约 100 候选含 username/mobile/userCampuses + keyword 命中 + HQ 校区筛选 18 人 + 归属守卫拒绝 HQ 员工授权进异主体，临时 franchisee 写后即删）

### Codex stop-time review 修复（2026-06-07，二次上线）
- [x] **越权 PII 暴露**：simple 投影加 username/mobile/userCampuses 时未分模式 → 任意登录用户（教师/销售）借 simple（仅需登录、无权限点）即可收集全员登录名/手机号/校区分配。修复：拆「成员管理模式（带 organizationId）」vs「通用模式」——成员管理模式要求 `franchise:write`（仅 super_admin/hq_admin，恰为成员管理页准入门槛，零误伤）且独享敏感字段投影 + keyword?50:100；通用模式恢复历史 `{id,nickname}` + take:200（所有 teacher/sales 选择器调用方零回归零暴露）。
- [x] **凭据泄漏**：两个 verify 脚本硬编码 prod admin 密码 `abc123abc`（dev 为 prod 镜像，密码即 prod 凭据）。改为强制从 `ADMIN_PASS` env 读取，缺失即 exit 2。
- [x] dev `verify-member-user-select-dev.mjs` 升级 14/14 全绿（新增 Case12 通用模式无敏感字段 + Case13 teacher 调成员模式 403 + Case14 teacher 通用 simple 无回归；临时无权用户用 INSERT...SELECT 复制 admin hash 避开 shell `$` 展开损坏）+ prod smoke 5/5（加 Case5 通用模式不泄露 PII）；二次 ssh-deploy exit 0 + 健康门禁通过。
- 注：仓库内既存多个 prod 脚本（backfill-schoolin/diagnose-homework-images 等）仍硬编码 `abc123abc` —— 历史遗留，本次未扩大改动范围，建议后续统一收口（轮换 prod 密码 + 全量改 env）。

### Codex stop-time review 第三轮修复（2026-06-07，三次上线）—— 投影门禁误挡 hq_admin
- [x] **门禁绕过投影**：新加的 `if (memberMode && !hasPermission(ctx.roles, "franchise:write"))` 用了**原始** `ctx.roles`，而 `franchise:write` 矩阵只列 super_admin、`hq_admin` 是 `UserOrganization.scopeRole` 靠 `getEffectiveRoles` 投影命中（withAuth 第 72 行正是这么做）。后果：纯 hq_admin（总部运营总监，无 super_admin RBAC 角色）调成员模式被误挡 403。修复：门禁改 `hasPermission(getEffectiveRoles(ctx.roles, ctx.scopeRoles), "franchise:write")`，与 withAuth 一致。
- [x] **校区过滤同源误挡**：同一 `isSuper=isSuperAdmin(ctx.roles)`（原始角色）还驱动 `if (!isSuper) where.userCampuses=...` 校区范围过滤 → 纯 hq_admin（无校区）即便过了门禁也被限到空校区集 → 看到 0 候选。修复：成员管理模式不施加校区过滤（已有 franchise:write 闸门 + orgMembershipWhere 控范围）：`if (!memberMode && !isSuper) ...`。
- [x] dev 15/15（新增 Case15：纯 hq_admin scopeRole 用户调成员模式 200 且看到 100 候选 org 级非空）+ prod smoke 6/6（新增 Case6：prod 临时 hq_admin 用户 200 + 100 候选）。三次 ssh-deploy exit 0 + 健康门禁通过。lessons #259 补通用教训 D。

### Codex stop-time review 第四轮修复（2026-06-07）—— prod smoke 可能遗留临时 hq_admin 幽灵账号
- [x] **隐患**：prod/dev 脚本的临时账号创建（复用 admin passwordHash → admin 密码即可登录）在 `try{}` **之外**，若某条 INSERT 抛错或 `chromium.launch` 失败，`finally` 的 cleanup 不执行 → prod 遗留「admin 密码可登录 + hq_admin 投影 super_admin」的幽灵账号（安全隐患）。
- [x] **修复**：① 把「建夹具 + 浏览器」全纳入 `try`，`browser` 改可空、`finally` 必跑 cleanup；② cleanup 每条 DELETE 独立 `tryDel`（前一条失败不连累删幽灵账号那条）+ 优先 user_organizations→users 顺序；③ cleanup 末尾**二次校验**复用 admin hash 的临时账号 0 残留，残留即 `process.exitCode=1` 报红。
- [x] dev 15/15 + prod smoke 6/6 全绿（cleanup 均打印「临时账号已彻底清除（二次校验 0 残留）」）；ssh 扫 prod 确认 `t_user_hq_prod_%`/`T_MSEL_%`/`t_uo_hqp_%` 三类**零遗留**。本轮仅改验证脚本（无 app 代码改动，无需重新部署）。lessons #259 补通用教训 E。
- 过程小坑：dev 反复登录后偶发 401（lessons #141 chunk 漂移），`docker restart app-claude` 重建即恢复。

### Codex stop-time review 第五轮修复（2026-06-07）—— cleanup 仍可能被 browser.close 阻断
- [x] **隐患**：`finally{ if(browser) await browser.close(); cleanup(); }` 中 `browser.close()` 在 cleanup **之前**，若它抛错（浏览器崩溃/超时）会中断 finally → cleanup 不执行 → 仍遗留幽灵账号。
- [x] **修复**：`browser.close()` 包独立 `try/catch`（吞错只打日志），cleanup 紧随其后必跑（cleanup 是 DB 清理、不依赖 browser）。两脚本同改。
- [x] dev 15/15 + prod smoke 6/6 全绿，cleanup 均 0 残留。本轮仅改验证脚本（无 app 代码改动）。lessons #259 教训 E 补「browser.close 须独立容错」。

### Codex stop-time review 第六轮修复（2026-06-07）—— browser.close 挂起(hang)仍能阻塞 cleanup
- [x] **隐患**：第五轮的 `try{ await browser.close() }catch{}` 只能捕获**抛出的错误**，但 close **挂起永不返回**（浏览器僵死）时 `await` 无限阻塞、catch 永远等不到 → cleanup 仍跑不到。
- [x] **修复**：finally 内 **cleanup() 同步前置**（execSync、不依赖 browser，绝不被 close 阻塞）；browser.close 移到其后并加 `Promise.race([close, setTimeout(res,5000)])` 超时兜底（resolve 不 reject），超时即放弃等待让进程退出。两脚本同改。
- [x] dev 15/15 + prod smoke 6/6 全绿，cleanup 均 0 残留。本轮仅改验证脚本。lessons #259 教训 E 补「await 可能 hang，关键清理须前置 + 超时兜底」。

### Codex stop-time review 第七轮修复（2026-06-07）—— try 体内 *Ctx.close() 挂起仍能阻断到达 finally
- [x] **隐患**：finally 已做对（cleanup 前置 + close 超时），但 `try{}` **体内**子 context 用完处还有裸 `await npCtx.close()`/`await hqCtx.close()`（dev 2 处 + prod 1 处）。`context.close()` 无默认超时，若挂起则卡死 try 体、根本到不了 finally → cleanup 不执行。
- [x] **修复**：删除 try 内所有子 context 显式 `await close`，统一由 finally 的 `browser.close()`（已带 5s 超时兜底）回收所有 context（关 browser 自动关其下全部 context）。try 内不再有无超时保护的可挂起 close。
- [x] dev 15/15 + prod smoke 6/6 全绿，cleanup 均 0 残留。本轮仅改验证脚本。lessons #259 教训 E 补「try 体内的资源 close 同样会挡到达 finally，子资源交由父级统一超时回收」。

## 2026-06-06：离职「0 业务依赖用户」FK 报错修复（users_successorUserId_fkey）

### 根因（已证实，dev 复现）
- 现象：给迁移来的 0 业务依赖用户办离职，红 toast 直吐 `Foreign key constraint violated on the constraint: users_successorUserId_fkey`，离职被挡（赖逸阳 Nick prod deletedAt 仍为 null）。
- dev 实测：`UPDATE users SET "successorUserId"=''` 精确触发该 FK（无 id='' 的用户）→ 元凶是**空字符串**被写进 successorUserId。
- **① 前端诱因** `user-transfer-wizard.tsx`：重置 effect(L71) 无条件 `mode="single"`；纠正 `mode→disable_only` 的 effect(L109) 依赖 `[noDependency, action]`，连续办多个 0 依赖用户时该数组不变 → 不触发 → `mode` 残留 `single`、`singleTo=""`，弹窗仍显示「无业务转移」(由 noDependency 驱动) → 提交 `{mode:"single", toUserId:""}`。
- **② 后端缺口** `user-transfer.service.ts`：validatePlan single 分支因 0 依赖跳过校验 + targets 空集提前 return（`""` falsy 不收集）；`computePrimarySuccessor` 用 `?? null` 拦不住 `""` → 写入 `successorUserId=""` → FK 违反。

### 修复清单
- [x] 后端：executeTransfer 入口 `normalizePlan` —— trim toUserId / perType 值，空白→undefined（根治，客户端不可信）
- [x] 后端：executeTransfer 退化 —— 0 业务 + 无接收人时 single/per_type 强制 disable_only（兜底陈旧客户端）
- [x] 后端：computePrimarySuccessor / resolveSuccessor 二次加固空白→null（normalizeUserId 取代 ?? null）
- [x] 前端：handleSubmit 以当前 noDependency 权威推导 effectiveMode；打开向导重置 data=null
- [x] 路由：transfer route prisma 错误走 serverError 收口（业务校验错误仍 422 回显，lessons #139）
- [x] dev 验证脚本 verify-offboard-empty-successor-dev.mjs：A/B/C API + D UI 连续离职 = 4/4 全绿
- [x] tsc 0 错 + dev DB 无残留测试用户、无空串脏数据
- [x] **prod 已部署 (2026-06-06)**：ssh-deploy exit 0 + 5 容器 healthy + /api/health 200 + 0 认证失败；prod smoke verify-offboard-empty-successor-prod.mjs 2/2 全绿（临时用户打崩溃载荷退化成功 successorUserId=NULL + 清理）；prod 无残留/无空串脏数据；赖逸阳 Nick 等迁移用户保持在职、现可正常离职
- [x] **越权缺口修复 (Codex stop-time review #1)**：接收人 ID 归一化提到路由权限校验【之前】（normalizePlan 导出，路由解析 body 后即归一化）——堵住「带空格 ID 让 campus_admin 校区边界校验空跑放行、executeTransfer 再 trim 出真实用户」的越权。回归 verify-offboard-campus-bypass-dev.mjs 2/2。lessons #258 通用教训 D 沉淀
- [x] **连续有依赖用户 mode 卡死修复 (Codex stop-time review #2)**：纠正 effect 对 offboard 两分支都给有效 mode（无依赖→disable_only / 有依赖→single），不再卡在残留 disable_only。回归 verify-offboard-consecutive-deps-dev.mjs 3/3（F1/F2 连续有依赖进第2步 single 选择器立即出现 + F3 有依赖单转 PromotionCode 改派）。lessons #258 通用教训 E 沉淀
- [x] **三轮 prod 部署全绿**：最终 ssh-deploy exit 0 + 容器 healthy + 0 认证失败 + smoke 2/2；dev 三脚本合计 9/9（连续有依赖 3 + 越权 2 + 0依赖 4）；tsc 0 错

---

## 2026-06-06：用户管理「状态」混乱修复 + 迁移离职识别

### 背景 / 诊断（已证实）
- 用户反馈：用户管理状态列「都显示启用」，明显不对。
- **诊断纠正**：迁移没错。旧库 `system_users.status`(0正常/1停用) 已正确迁成新库 `status`(1启用/0停用)。
  抽查证据：涂静怡/何荣芳/原梓航 旧库 status=1(停用) → 新库 status=0(停用) ✅。
- **真正的 bug**：`users-tab.tsx:214-223` 把「停用且可编辑」用户渲染成深色【启用】**操作按钮**，
  与「已启用」的深色【启用】**徽章** 文字/颜色完全一样 → 肉眼无法区分 → 看起来全是启用。
- 旧系统（芋道框架）无独立「离职」字段，只有 status(停用)+deleted(软删) 两个信号；新库当前离职(deletedAt) = 0 人。

### 用户决策（已拍板）
- 旧库 status=1（停用，119人）→ 新系统标记「离职」(deletedAt 软删)
- 旧库 deleted=1（33人）→ 迁入并标记「离职」

### #1 UI 修复（前后端）✅ 完成 + **prod 已部署**（dev 8/8 + prod 6/6 全绿，2026-06-06）
- [x] 后端 `user.service.ts`：`queryUsers` 拆 `employmentFilter`(在职状态) + `accountFilter`(账号状态)
- [x] API `/api/users/route.ts`：解析 `employment` + `account` 两个参数 + 旧 `status=` 向后兼容映射
- [x] 前端 `users-tab.tsx`：双筛选下拉 + 状态列只显当前徽章(启用深/停用浅+离职红) + 启停切换移操作列 + 离职守卫 `status===1`→`!deletedAt`
- [x] tsc 全绿 + dev 重启 + `verify-user-status-dimensions-dev.mjs` 8/8（A 双维度 5 + B 兼容 2 + C 前端徽章 1）

### #2 迁移工具识别离职 ✅ 代码完成（逻辑验证 5/5；端到端待真实重迁）
- [x] 调研连锁：订单/线索 seller 走外键 relation include **不过滤 deletedAt** → 标离职不丢历史归属
- [x] 发现冲突：现有 `repair-deleted-sellers.ts` 墓碑方案（deletedAt=NULL）与「离职=deletedAt 非null」相反
- [x] deletedAt 时间源决策：用户先选 update_time → 实测 67% 被批量刷成迁移日不可靠 → 改 **login_date 优先，无则迁移日**
- [x] 改 `02_users.ts`：取数去 `deleted=0` 过滤（迁入 deleted=1）+ 离职判定 `status=1∨deleted=1` + 离职账号 `status=0`+`deletedAt=login_date/迁移日` + 统计加离职计数
- [x] **Codex stop-time 修正**：离职账号 username 兜底从「完全跳过」改为「按在职/离职分流匹配」——跳过会让离职账号在多校区迁移中每 dept 重建造重复用户（idmap 按 dept 隔离、跨 dept 复用靠 DB 查询兜底）
- [x] `repair-deleted-sellers.ts` 退役：文件头 @deprecated + 运行时硬守卫（需 `--force-deprecated`）
- [x] `verify-left-classification.ts` 旧库只读逻辑验证 5/5（取数扩大/离职判定/deletedAt 来源/离职 status=0/在职 null）
- [ ] **待真实迁移环境**：db-reset + 全链重迁后端到端验证新库（dev 预研切片 idmap 链不完整，dry-run 跑不通）

---

## 2026-06-05：全局搜索索引缺失修复（吕金鉴搜不到 + 10 实体核查）

### 诊断结论（已实证）
索引 = **冻结在上次成功全量同步 2026-06-03 08:13 UTC 的快照**，之后新建/迁移导入的数据全缺。

| 实体 | Meili 索引 | DB 真实 | 状态 |
|---|---|---|---|
| students | 6324 | 23239 | ❌ 缺 16915 |
| leads | 6322 | 23229 | ❌ 缺 16907 |
| orders | 7317 | 21266 | ❌ 缺 13949 |
| agreements | 9023 | 12472 | ❌ 缺 3449 |
| reconciliations | 5672 | 17358 | ❌ 缺 11686 |
| users | 70 | 340 | ❌ 缺 270（含吕金鉴）|
| classes | 0 | 0 | ✅ DB 本空（非 bug）|
| refunds | 0 | 0 | ✅ DB 本空（非 bug）|
| discount_policies | 11 | 11 | ✅ 一致 |
| course_skus | 360 | 360 | ✅ 一致 |

证据：students 上次同步前=6324（=索引现值）之后=16915；users 之前=70 之后=270；吕金鉴 createdAt=2026-06-05 00:36（同步后 2 天，迁移直写）；`SET ROLE ems_app` 无上下文实测=0 行。

### 根因（两条叠加）
1. cron `rebuildAllSearchIndexes` 没包 `runWithRlsBypass` → 阶段7 后 prisma=ems_app（RLS 强制），worker 无 org 上下文 → syncAll 各 RLS 表取 0 行 → `addDocuments([])` 空操作 → 索引冻结。
2. 迁移/批量导入绕过 service 层增量 upsert。

### 方案（已审批：A 我写脚本现跑 + B 全 4 处）
- [x] A. 止血：`scripts/reindex-search.mjs` 经 /api/admin/search/init（super_admin bypass）全量重建。
  - **prod 已跑（13s）**：10 索引 doc 数全部 == DB（students 23239/leads 23229/orders 21266/agreements 12472/users 340/reconciliations 17358）。
  - **prod 验证**：搜「吕金鉴」「136****9156」均命中吕金鉴本人 ✅
- [x] B1. `search-reindex.ts` 包 runWithRlsBypass —— dev 受控验证：删吕金鉴 doc → 触发 cron JOB → doc 恢复、搜索命中 ✅
- [x] B2. `/api/admin/search/init` 显式包 bypass（防御）
- [x] B3. `/api/search/sync` 收紧 super_admin + bypass
- [x] B4. 迁移收尾 runbook 加 §4.3b（每次 --apply 后必跑 reindex）
- [x] tsc 0 错
- [x] commit（分支 fix/search-reindex-rls-bypass）+ ssh-deploy prod ✅（exit 0，种子幂等同步 OK、env 完好）
- [x] **prod 受控 B1 验证（上线后）**：删吕金鉴 doc → 搜不到（复现原 bug）→ 触发上线后 cron JOB → 找回 ✅
- [x] prod 终态核对：10 索引 doc 数全部 == DB（students 23239/leads 23229/orders 21266/agreements 12472/users 340/reconciliations 17358，classes/refunds=0 本空）✅

### 收尾
- 代码在分支 `fix/search-reindex-rls-bypass`，prod 已运行此代码。是否合并回 main 待用户定。
- 今晚 03:00 起 cron search-reindex 自动跨 org 全量保鲜。

### 副发现（不在本次修复范围，记录待议）
- syncAll 用 addDocuments 只增不删 → 软删/重迁的旧 ID 文档变孤儿。dev 索引因多次 db-reset 重迁已膨胀（students 索引 31370 > DB 23239）。prod 是追加式迁移无孤儿（索引 ≤ DB），不受影响。彻底洁净需 reindex 前 deleteAllDocuments，但会牺牲"同步失败时索引仍可用"，本次不改。

---


## 2026-06-05：用户管理 340 人检索难（方案A 服务端搜索/筛选 + 方案B ⌘K 深链）

### 背景
- 系统设置→用户管理已 340 人（直营+加盟扩张），原页面仅分页无检索，找人需逐页翻。
- 用户决策：方案A 全维度筛选（关键词+角色+校区+状态）+ 方案B 轻量版（user 已在 Meili 索引，仅补 ⌘K 深链跳转高亮）。

### 实现（5 文件）✅
- [x] 后端 `user.service.ts:queryUsers` 加 keyword/roleCode/statusFilter；校区 scope 与校区筛选都作用于 userCampuses，用 AND 数组求交避免同 key 覆盖；keyword OR 匹配 昵称/登录名/手机号/邮箱（英文 insensitive）；statusFilter 五态 onboard/active/disabled/left/all，未指定回退 includeDeleted 老语义
- [x] `api/users/route.ts` handleGet 读 keyword/roleCode/status 透传；status 白名单校验
- [x] `users-tab.tsx` 工具栏（搜索 Input 300ms 防抖 + 角色/校区/状态 三 Select + 重置）；删 includeDeleted checkbox（并入状态下拉）；highlightUserId 行高亮 ring + scrollIntoView；ALL 哨兵规避 shadcn 空 value
- [x] `settings/page.tsx` URL 感知 tab/highlight/q（优先级 URL > 持久化 > 默认），透传给 UsersTab
- [x] `command-palette.tsx` 用户组 onSelect 改 navigateUser → `/settings?tab=users&highlight=<id>&q=<username>`（q 保证目标必出现在结果 + highlight 视觉定位）

### 验证 ✅
- [x] tsc 0 错
- [x] dev Playwright `scripts/verify-user-search-dev.mjs` 11/11 全绿（基准动态采集：onboard=340/disabled=117/teacher=115/sales=161/斗门井岸=63）：状态三态 total 精确 + 每行 status=0 + 关键词命中昵称/登录名 + 角色/校区 total 精确 + 分页首行不同 + 组合 sales+校区=30 + 深链高亮行命中

### prod 部署 ✅（2026-06-06）
- [x] deploy.sh prod ssh-deploy 全绿：No pending migrations（本次无 migration）+ /api/health 200 + ems_app 业务连接生效 + 30s 日志清白
- [x] prod Playwright `scripts/verify-user-search-prod.mjs` 8/8 全绿（基准 ssh 实采 onboard=340/disabled=117/teacher=115/sales=161）：状态三态 total 精确 + 每行 status=0 + 关键词命中昵称/登录名 + 角色 total 精确 + 深链高亮行命中（莫家豪Moko 东莞星河城校区）

---


## 2026-06-05：成员管理 scopeRole 中文化 + 「点不开」修复

### 根因（已确认）
- DB（dev+prod）`organizations.type` 实际存 `franchise`（5 行），代码侧权威值统一是 `franchisee`（schema 注释 / TS 类型 / 全部 prisma 查询 / dev 夹具 / scopeRole 前缀）。
- 源头：`scripts/migrate-legacy/campus-config.ts` 的 `orgType: "direct" | "franchise"` 少一个 e，经 `01_org_campus.ts`/`p3_tenant_isolation.ts` 落库。
- 症状链：成员管理→新增授权→`filteredScopeRoles` 因 `type !== "franchisee"` 落到 `return []`→下拉空→「点不开」。
- 同一漂移静默打挂：`franchise-dashboard.service.ts:211`（加盟商计数=0）、`franchise-account-deactivator.ts:49`（停用 cron 不命中）。
- 服务端 `user-organization.service.ts:54` 也判 `type !== "franchisee"`→只改前端无效，必须修数据。

### Fix 1 — 数据漂移修正（根因）✅
- [x] dev/prod：`UPDATE organizations SET type='franchisee'`（各 5 行，已执行）
- [x] 修迁移源头 `campus-config.ts`：union + 6 处 `orgType` → `franchisee`
- [x] 修迁移自检脚本 `p3_tenant_isolation.ts:62` 断言 `type !== "franchise"` → `"franchisee"`（Codex stop-time 拦截：否则跨租户隔离验证一跑就抛「加盟 org 配置错误」）+ `01_org_campus.ts:60` 注释
- [x] 自证：dev/prod 仅 direct/franchisee；prod 活跃加盟商计数恢复=5

### Fix 2 — scopeRole 全面中文化（HQ + 加盟商同步）✅
- [x] 抽 `SCOPE_ROLE_LABELS` map；表单 Label/placeholder、列表表头/Badge、说明文案、撤销弹窗全中文化

### 验证 ✅
- [x] tsc 0 错；dev Playwright 5/5 全绿（A1 数据 + A2 加盟商 2 中文项 + A3 HQ 3 中文项 + A4 真实创建授权通过 + A5 表头中文）；prod 只读 3/3

### 待办（需用户确认）
- [ ] 部署前端中文标签到 prod（数据修正已使 prod「点不开」当下即好；中文标签需 deploy.sh 上线）

---


## 2026-06-02：手建课程目录被误判「占位」丢失修复（活跃手建 + 下架迁移）

> 用户报告：手建的 rolling/multi-seasonal 18 SKU 双课程体系不见了，只剩迁移的 342 个旧库 SKU 活跃。
> 根因：lessons #227 误把手建 catalog 当「占位」→ seed-prod 传 skipCourseCatalog=true 彻底不灌。
> 用户决策(AskUserQuestion)：① 恢复手建为活跃 + 迁移整体下架（保留供历史订单引用）② 下架迁移分类/课程加「【历史】」前缀。
> 触发铁律 #230：全量重置重迁。

### 代码改动（4 文件）✅ 完成
- [x] `seed-prod.cjs`：去掉 skipCourseCatalog，恢复灌手建 18 SKU（活跃）
- [x] `seed-data/course-catalog.cjs`：移除 3 处 reconcileId（曾劫持迁移同名 cuid 行 = #227"冲突"根因），纯 seed-* id upsert
- [x] `seed-data/index.cjs`：runLoaders 注释更新（修正 #227 错误定性）
- [x] `06_products.ts`：迁移末尾整体下架（status=0）+ 分类/课程加【历史】前缀。**Codex stop-time 拦截后改 idmap 精确集（skuIds/courseIds/catIds）限定，不盲扫 id NOT LIKE 'seed-%'**（防误伤 UI 新建目录）；dev 插 ui-test-* 验证未被碰

### 验证 + 重迁
- [x] dev 预演（prod 路径）：reset --skip-seed → seed-prod.cjs（手建18活）→ 06_products（迁移342下架+【历史】）→ 验证全绿（活跃选择器只返18手建 / 前缀精确 / 再幂等 seed 不劫持，#227 硬场景通过）
- [x] 沉淀 lessons #232（推翻 #227）+ #227 加修正横幅 + memory migration-driven-dev
- [x] **prod 重置**：用户交互式 `db-reset` 完成（业务表全 0 / 组织=1 / catalog=手建 4分类·2课程·18SKU 全 status=1 活跃·0 迁移残留 → **catalog 修复在 reset 生效**）
- [x] **清本地 prod idmap**：`rm -f _idmap/*.prod.*`（10 → 0，清 reset 前 stale 映射）
- [x] ~~导字典（脚本化）~~ **作废**：脚本导入的 5882 条数据有误（用户已更新各城市字典）。**用户拍板：唯一字典源 = UI 导入（用户维护），脚本/CSV 退役**

### 🔁 字典源治理（2026-06-02 用户拍板：统一唯一源）
> 病灶：双写源（用户 UI 维护的演进数据 + 我导出的 CSV 化石）→ 重灌化石覆盖真实数据 = 字典「有误」根因。唯一源根除漂移。
- [x] **退役脏源**：删未跟踪 `import-school-dicts.ts` + `school_dicts_seed.csv`（从未 commit，零历史包袱）
- [x] **归一化下沉服务端**：新建 `src/lib/school-city.ts:normalizeSchoolCity`（去「市」+trim）；接入 3 处写路径 `importSchoolDicts`/`createSchoolDict`/`addToDictAndEnable`，查重与写入统一归一化形态 → 无论 Excel 写「珠海/珠海市」入库一律「珠海」，代码强制不漂移。纯函数 8/8 + dev 真实服务 round-trip 双证据（写入归一化 + 去重按归一化命中 skip）
- [x] **Codex stop-time 修复**：`addToDictAndEnable` 字典查重补 `level`（原 `(city,name)` 漏 level → 同城同名不同学段复用错 SchoolDict），对齐 `importSchoolDicts` 自然键。dev 验证同名小学/初中精确区分；二次 ssh-deploy 上线
- [x] **部署 prod**：`ssh-deploy` 把归一化代码 + 列错位防御送上线（exit 0 / 健康 200 / catalog 幂等 seed 保持 18 SKU 活跃）
- [x] **清 prod 脏字典**：pg_dump `backups/school_dicts-before-truncate-20260603-100148.sql.gz`(180K) → `DELETE campus_schools(0) + school_dicts(5882)`→ 复验 0/0 COMMIT（沿用 deploy.sh:583 FK 安全顺序）
- [x] **用户 UI 导入正确字典**（用户动作；落库即归一化）← 已完成（migrate 114 学校命中 750 佐证字典已正确导入）
- [x] **复验 prod**：迁移后 750 命中 == dev 基线，字典口径正确
- [ ] 文档：plan Phase A/C 字典步骤改「UI 导入」+ lessons 沉淀「唯一字典源=UI」治理规则

- [x] **migrate 114**：`migrate-all --depts=114 --prod --apply`（10 阶段全链 450.6s 全绿；catalog 重建后迁移 342 SKU 整体下架+【历史】前缀）
- [x] **复验**：114 全量对账全绿（命中 750 / 学生 1083 / 订单 1934 / 课时 1957 / payment 1934 / agreement 1676 / catalog 18活+342归档 / 金额违例 0 / 孤儿 0）
- [x] pg_dump prod → restore dev 字节级镜像（dev==prod，13 指标一致 + _prisma_migrations 72 保留）
- [x] **Meilisearch 重建索引**（2026-06-03）：迁移经 Prisma 裸写绕过应用层 Meili 同步 → 容器内入队 BullMQ `search-reindex`（jobId=5 completed）→ `initSearchIndexes()+syncAll()`。等 Meili 消化后 10 索引 doc 数与 prod DB 行数 **1:1 零漂移**（students/leads 1083 · orders 1934 · agreements 1676 · users 25 · skus 360 · policies 11 · reconciliations 1582 · classes/refunds 0）。凭证全程不出容器

## 2026-05-28：Prisma 连接改非 superuser ems_app（根治 lessons #209 RLS 限制）

> 用户决策：① 方案 A 双 URL 拆分（Prisma 官方 directUrl）② 一次性完成 ③ dev 明文 + prod sops 加密入 Git
> Plan 文件：`/Users/lvjinjian/.claude/plans/silly-discovering-orbit.md`

### 目标
M2.6 阶段 6 deny-by-default 已上线但留下软兜底（lessons #209）：业务 Prisma 用 superuser/bypassrls 连接，"无上下文"分支保持 superuser → DB policy 仍被绕过，靠应用层主动审计清零兜底。本次切到非 superuser `ems_app`，让 DB deny 对任何漏包装入口硬兜底 0 行。

### 14 个子任务（TaskList 跟踪）✅ 全部完成 2026-05-28
- [x] T1：migration `20260528120000_ems_app_enable_login`（ALTER ROLE ems_app WITH LOGIN 幂等，无密码）
- [x] T2：`prisma/schema.prisma` 加 `directUrl = env("DIRECT_URL")`
- [x] T3：`src/lib/env.ts` zod 加 `DIRECT_URL` + `EMS_APP_DB_PASSWORD` 必填
- [x] T4：`docker-compose.{dev,prod}.yml` DATABASE_URL 切 ems_app，新增 DIRECT_URL 走 ems(_prod)
- [x] T5：`.env` 模板加新字段；`.env.development.local` dev 明文 ems_app_dev_2026；`.env.production.local` openssl rand-base64 32 + sops 加密入 Git
- [x] T6：`deploy.sh` 新 `set-ems-app-password` + `load_env_for_local_build` helper（含 PROD_REQUIRED_KEYS 全字段占位）+ ssh-deploy 末尾 restart app-claude
- [x] T7：`scripts/check-schema-drift.sh` 优先取 DIRECT_URL
- [x] T8：4 个 seed 脚本（seed.ts/seed-prod.ts/seed-prod.cjs/seed-class-levels.ts）datasourceUrl 走 DIRECT_URL
- [x] T9：53 个 `scripts/verify-*.mjs` 批改 PrismaClient 实例化（perl 一次性替换）
- [x] T10：新建 `verify-prisma-connection-role-{dev,prod}.mjs`
- [x] T11：**dev 33/33 全绿** — verify-rls-phase1 26/26 + verify-prisma-connection-role 7/7。额外修复 4 处 RLS 表派生 helper bypass tx（pickOrgIdRow）+ C1/D1 用例预期反转 + 2 个 dev-test-rls 端点 raw 改 DIRECT_URL
- [x] T12：prod sops 加密 .enc + VPS 同步 + chmod 600
- [x] T13：**prod 部署成功** — migration ✅、set-ems-app-password ✅、ems_app role `t|f|f`、11 张 RLS 表无上下文裸查全 0、`[rls-shadow-audit] ✅ 四项巡检全绿`、/api/health 200、Authentication failed 0。修过部署期顺序 bug（ssh-deploy 后必须 restart app-claude）
- [x] T14：文档收尾（lessons #211 含 8+2 条要点 / plan_m26_rls 阶段 7 / MEMORY 索引）

### 待用户后续做
- 24h 观察 prod `console.warn '[rls-shadow][no-context]'` 计数（应不增；通道 C 仍保留作"新增漏包装入口"告警）
- 浏览器 smoke：admin 登录 + 财务对账页 + 销售线索看板（W8 重置后 prod 业务数据空，主要看 UI 渲染/数据 fetch 通路无 500）
- commit 提交本次改动到 Git（含 .env.production.local.enc 加密版本）

### 关键文件
- migration: `prisma/migrations/20260528120000_ems_app_enable_login/migration.sql`
- 配置: `prisma/schema.prisma`、`src/lib/env.ts`、`docker-compose.{dev,prod}.yml`、`.env.{development,production}{,.local}`
- 部署: `deploy.sh`、`scripts/check-schema-drift.sh`
- 数据: `prisma/seed.ts`、`prisma/seed-prod.cjs`、`scripts/verify-*.mjs`（批改）
- 文档: `tasks/lessons.md` #211、`tasks/plan_m26_rls.md`、`MEMORY.md`

### 验证与回滚（详见 plan 文件）
- 回滚秒级：`.env.{development,production}.local` 把 DATABASE_URL 切回与 DIRECT_URL 同值，重启 app-claude
- migration 幂等无需回滚

---

## 2026-05-27：生产数据库与七牛 bucket 全量重置 + env 体系系统化（待执行）

> 用户决策（2026-05-27）：① dev 凭据代码层 mock 化 ② 七牛用 qshell 批量删 ③ Secrets 升级到 L1+L2（zod 强校验 + sops+age 加密入 Git）

### 总体目标
- 生产环境 DB / 七牛 bucket / Meilisearch / Redis 全量重置到"出厂态"，admin + 角色 + 课程级别 + 优惠政策 4 类种子写回
- env 三层防御落地：模板对齐 / zod 启动期强校验 / sops+age 加密入 Git
- dev 与 prod 凭据物理隔离：dev 不再持有任何真实支付/小程序密钥
- `deploy.sh ssh-deploy` 修复 lessons #168 根因（永不覆盖 prod env）
- Cloudflare Tunnel 在 dev 保留 + 硬化（fake-ip filter 固化到文档）

### W1：env 模板对齐与字段全清单（30min，0 风险）✅
- [x] grep 全仓 `process.env.*` 得到代码引用 79 字段（含脚本/测试 32 个）
- [x] 重写 `.env.development` 模板：保留弱默认 + 真实密钥位置全 `<PLACEHOLDER>` + dev 支付字段标注"代码层 mock"
- [x] 重写 `.env.production` 模板：补齐所有字段（含 WECHAT_USER_TRANSFER_TEMPLATE_ID / ALIPAY_NOTIFY_URL / WECHAT_HOMEWORK_*_TEMPLATE_ID）
- [x] 修 docker-compose.prod.yml：删死字段 `WECHAT_OVERDUE_TEMPLATE_ID`（src 无引用）+ 补 12 个未映射字段（lessons #76 陷阱）
- [x] 修 docker-compose.dev.yml：与 prod 对齐 + 微信支付/支付宝默认改 `MOCK_*` 字符串
- [x] verify：`docker compose config -q` dev/prod 都 ✅ resolve OK；三向对齐扫描 0 缺漏

### W2：zod 启动期强校验（2h，低风险）✅
- [x] 新建 `src/lib/env.ts`：zod schema 定义所有应用层字段；必填缺失 + prod 关键缺失双层校验
  - 必填（缺则 crash）：DATABASE_URL / AUTH_SECRET(≥16) / AUTH_URL / MEILI_MASTER_KEY(≥8) / MEILI_URL / CHROMIUM_TOKEN(≥16)
  - prod 必填（dev 可空）：QINIU_*4 / WECHAT_APP_ID/SECRET / WECHAT_MINI_APP_ID/SECRET / WECHAT_PAY_*5 / ALIPAY_*3 / REDIS_URL
  - 可选有默认：CLASS_HOUR_LOW_THRESHOLD=4 / SALES_LOW_BALANCE_THRESHOLD=24 / ORDER_PAYMENT_TIMEOUT_HOURS=24 / ENABLE_RLS=true
- [x] Edge/Client runtime 用 Proxy 拦截，访问 env.X 即 throw（防止 secret 被编译进 client bundle）
- [x] 在 `src/instrumentation.ts` `register()` 顶部 import env.ts → 触发校验
- [x] 替换核心 lib：`src/lib/meilisearch.ts` / `src/lib/qiniu.ts` / `src/lib/jobs/redis.ts` 改用 `env.X`
- [x] verify：`tsc --noEmit` 0 错 + tsx 负向测试空必填字段 crash 且错误信息含字段名+中文+指向模板

### W3：dev 支付凭据代码层 mock 化（1.5h，中风险）✅
> 用户决策（2026-05-27）：**仅 mock 微信支付/支付宝**，小程序保留 prod 凭据（dev 可测真实 wx code → openid 闭环，不动财）。七牛 AK/SK 暂保留共用（bucket 已隔离）。
- [x] `src/lib/wechat-pay.ts` 4 个出口加 dev mock 守卫：createNativeOrder（返 `MOCK_QRCODE_DEV_<orderId>`）/ queryOrderByOutTradeNo（返 NOTPAY）/ createRefundOrder（返 mock SUCCESS）/ closeOrder（no-op）
- [x] `src/lib/alipay.ts` 4 个出口同样守卫：createPrecreateOrder / queryAlipayOrder / createAlipayRefund / closeAlipayOrder
- [x] 所有 mock 分支带 `[lib MOCK dev]` 控制台日志便于审计
- [x] 回调解析函数（parsePaymentNotify / verifyNotifySign / decryptNotifyResource）保留真实逻辑，dev 通过 mock-payment-notify 端点手工触发（端点待 W7 文档说明）
- [x] **小程序**保留 prod 凭据不动
- [x] **七牛**保留共用（dev bucket 已隔离）— 在 W7 `docs/secrets.md` 标注"AK 泄露=两环境同失守"
- [x] 清空 `.env.development.local` 中支付密钥改 `MOCK_*` 字符串
- [x] verify：tsx 正向跑 8 mock 出口全绿 + console 含 [MOCK dev] 日志 + 负向 prod 模式 + 缺密钥触发 env.ts 强校验 crash

### W4：`deploy.sh prod db-reset` 增强（1.5h，中风险）✅
- [x] 新建 `scripts/wipe-qiniu-bucket.mjs`：listPrefix 分页 + batchDelete 分批 1000；零新依赖（复用项目 qiniu SDK）
- [x] 三重防护：① dry-run 默认 ② --execute 模式 stdin 输 WIPE-QINIU ③ bucket 名含 prod 必须 --i-know-this-is-prod
- [x] deploy.sh prod db-reset 改 7 步流程：备份 → dry-run 七牛 → migrate reset → wipe 七牛 → 清 Meili → FLUSHDB → seed
- [x] Meili 清理：docker exec app-claude 拉索引列表后逐个 DELETE
- [x] Redis 清理：docker exec redis-claude redis-cli FLUSHDB
- [x] admin 密码改 `read -rsp` 不回显 + 二次确认
- [x] SystemConfig 表：通过 prisma migrate reset 已删表后由 seed-prod 不重建（销售月目标等需重新配）
- [x] verify：bash -n 语法 OK + wipe dry-run 显示 prod bucket 238 对象 + --execute 缺 prod flag 退出码 2（防护到位）

### W5：`deploy.sh ssh-deploy` 修 lessons #168 根因（20min，低风险）✅
- [x] 删除 `scp .env.production.local` 步骤（彻底不传 prod env，根治 lessons #168）
- [x] 改为：部署前检查 VPS `/opt/ems/.env.production.local` 存在 + 非空 + chmod 600；不存在则 err 退出并打印手工 scp 指引
- [x] 仍保留 `scp .env.production`（模板）+ `scp $COMPOSE_FILE`（compose 文件）— 这两个不含 secret
- [x] README/docs 首次部署段 → W7 docs/secrets.md 一并写
- [x] verify：bash -n 语法 OK + ssh 实际跑检查命令返回 "OK 600"（符合预期）

### W6：sops + age 加密入 Git（1 天，L2 升级）✅
- [x] `brew install sops age`（sops 3.13.1 + age 1.3.1）
- [x] `age-keygen -o ~/.config/sops/age/keys.txt` 生成 master key（chmod 600）
  - **public key**: `age1mxtkqpsarmxcve4j2mqg3vfw6fvd5msr4uvj39fxgx556jkn3s7qcp3urp`
  - **⚠️ private key 用户必须立即备份到 Google Password Manager**（条目 sops-age-master-key；丢失=所有 .enc 永远解不开）
- [x] 项目根 `.sops.yaml`：dotenv 格式 + .local/.local.enc 双向规则 + 公钥列表
- [x] `sops -e` 生成 `.env.development.local.enc`（8.5KB）+ `.env.production.local.enc`（10KB）
- [x] `.gitignore`：`.local` 仍 ignore，`!.env.*.local.enc` 例外允许提交，`*.age.key`/`keys.txt` 加 ignore
- [x] `deploy.sh` 加 `encrypt` / `decrypt` 子命令（含 SOPS_AGE_KEY_FILE 显式注入，新版 sops 3.13 不再默认查找）
- [x] 新成员 onboard 流程见 W7 docs/secrets.md
- [x] verify：bash -n OK + dev/prod round-trip KEY=VALUE 完美一致（dotenv 模式按预期丢空行/注释，不影响运行）+ git ignore 正确（.local ignored, .enc 可提交）

### W7：Cloudflare Tunnel 硬化与文档（1h，0 风险）✅
- [x] 写 `docs/dev-setup.md`（5.5KB）：先决条件 / 解密 / 启动 / Clash fake-ip-filter 必备段（lessons #156）/ dev 凭据隔离 / 命令速查 / troubleshooting
- [x] 写 `docs/secrets.md`（7.8KB）：三层防御架构图 / sops+age 操作手册 / 新成员 onboard / age key 备份 / 应急 rotate 流程（含 5a master key 泄露 + 5b 业务密钥泄露）/ 升级路径 / 季度审计 checklist
- [x] `deploy.sh` 新增 `dev tunnel-check`：检查容器在跑 + 拉日志看 Registered/198.18.x.x 信号 + curl 公网域名验通
- [x] 帮助文本新增 `encrypt`/`decrypt`/`tunnel-check` 3 个命令

### W8：执行重置（30min，🔴 高风险，按顺序）✅
**前置条件**：W1-W7 全完成并验证 + 用户最终确认 + 阴雨周末非业务高峰

- [x] **8a**：备份 → /opt/ems/backups/ems-before-reset-20260528-004613.sql.gz（168K）（脚本自动）
- [x] **8b**：执行 `./deploy.sh prod db-reset`，输入 YES + WIPE-QINIU + 新 admin 密码 — 7 步全跑通
  - 七牛 batchDelete 238 对象
  - Meili 删全部索引
  - Redis FLUSHDB（FLUSHDB 后 BullMQ 重启自重建 32 key meta，正常）
  - seed 写入 6 角色 + admin + 12 课程级别 + 7 优惠政策
- [x] **8c**：自动验证 — DB 纯净 + 七牛 0 对象 + Meili 0 索引 + 健康检查 OK
- [x] **8d**：用户手动 smoke test 全绿（登录/角色/字典/优惠政策/0 学员/0 订单 6 项确认）
- [x] **8e**：lessons #210 沉淀（8 条要点：env 三层防御 / compose 三向对齐 / dev mock 化 / sops dotenv 3 陷阱 / db-reset 7 步 SOP / Redis FLUSHDB 自重建 / ssh-deploy 永不覆盖 / Google PM 备份限制）

### 风险与回滚
- DB 回滚：8a 备份 `local-backup-final-*.sql.gz` → `gunzip | docker exec -i postgres-claude psql -U ems_prod -d ems`
- 七牛回滚：qshell 删除是**不可逆**的（普通 bucket 没有版本控制），如果开过"多版本"则可恢复；建议在 W4 加 `--dry-run` 默认行为，看清 key 列表再 `--execute`
- env 回滚：每次 sops 修改前 git commit，sops -d 可恢复

### 验收标准
- ✅ W1-W7 全完成，每个 W 都有 verify 通过证据
- ✅ W8 执行后 prod 数据库纯净 + 七牛 bucket 0 对象 + 6 角色/12 课程级别/7 优惠政策齐
- ✅ smoke test 全流程跑通
- ✅ `tasks/lessons.md` 沉淀 1 条新教训（env 三层防御 + 重置 SOP）

---

## 2026-05-27：Codex 崩溃后恢复 M2.6 RLS 阶段 5 工作

> 症状：上一轮 Codex 因工具调用解析失败中断；目标是读取当前 git 状态和最近 diffs，确认 M2.6 RLS 阶段 5 影子模式相关改动是否已闭合，并补齐验证/文档。

- [x] 读取 `tasks/lessons.md`、`tasks/todo.md`、git status 和最近提交，确认工作区当前干净、`main` ahead 101、无 staged/unstaged diff
- [x] 识别上一轮实际工作：M2.6 阶段 5 prod `ENABLE_RLS=true` 影子模式 + `rls-shadow-audit` + with-auth/mini-auth 埋点 + no-context 通道 C + 5 个裸入口 `runWithRlsBypass`
- [x] 审查剩余裸 route：`health` / `file` / NextAuth / 改密 / 上传回调 / mini binduser / mini debug 均不直接访问 12 张 RLS policy 表；mini binduser 只做员工绑定，不 join students
- [x] 运行静态验证：TypeScript、cron catalog 同步、必要的 build（已被阶段 6 收尾覆盖：tsc 0 + build + dev rls-phase1 26/26）
- [x] 运行 dev RLS 专项验证（已被阶段 6 覆盖：dev shadow 5/5 + flagon 全绿 + prod smoke 全绿）
- [x] 结论：阶段 5 影子模式 + 阶段 6 deny-by-default 已全部 prod 上线（commit a265d4e），此恢复任务目标达成

## 2026-05-25：Codex 工具调用解析失败诊断与修复

> 症状：`The model's tool call could not be parsed (retry also failed)`；目标是在当前仓库定位导致工具调用 JSON/schema 无法解析的根因并修复。

- [x] 读取 `tasks/lessons.md` 与最近 git log，确认历史约束和近期改动背景
- [x] 全仓定位 `src/` 中 OpenAI/Codex/LLM 工具调用、`tools`、`tool_choice`、JSON schema、API 参数相关代码：`src/` 无 LLM function-calling，只有前端画布工具栏数组
- [x] 检查 schema 合规性：`.claude/settings.json` 与 Codex 插件 `review-output.schema.json` 均可 JSON.parse，schema 无空 enum/非法 type
- [x] 定位具体根因文件和行号：`CLAUDE.md:30/33/49/89-94` 与用户级 `~/.codex/AGENTS.md:28/45` 的伪工具/强制子代理/大文件上下文规则会诱导无效工具调用；本仓库新增 `AGENTS.md:9-14` 覆盖
- [x] 运行类型检查/单元测试/专项验证，证明工具调用可正常解析：当前会话修复后继续成功执行 `exec_command`/`apply_patch` 工具调用；`codex doctor` 本地配置加载正常但受沙箱网络限制无法连 ChatGPT 端点
- [x] 在本节记录最终根因、修复点和验证方式：根因不是业务 `src/`，而是 Codex/Claude 项目提示层使用不存在的 `AskUserQuestion` 伪工具并鼓励不可用子代理；修复为只调用真实工具名、普通文本兜底、定向读取大文件

## M2.5 批 1：销售线接入 withOrgScope — 2026-05-23

> 对齐 `plan_franchise.md` M2.5 全仓 service 渐进接入 withOrgScope
> 决策（用户已确认 2026-05-23）：① 分 5 批渐进 ② 首批 = 销售线 ③ 保留 SchoolIn/HQ 看板 org 边界 ④ M2.5 全完成后立即 M2.6 dev 灰度

### 改造范围（5 service / 15 query 函数 / 13 API 路由）
- [x] `lead.service.ts`：queryLeads / getLeadById / updateLead / deleteLead（+createLead 不动，写入侧由 Extension 派生）
- [x] `follow-up.service.ts`：queryFollowUps（FollowUp 表无 organizationId 冗余列，走 `student.organizationId` 嵌套过滤）
- [x] `visit.service.ts`：queryVisits（Visit 表自带 organizationId 列）
- [x] `lead-board.service.ts`：LeadBoardScope 接口扩 `orgScope: OrgScopeInput` 字段；getLeadBoardCounts / getUnfollowedLeads / getNewLeadsToday 受影响
- [x] `student.service.ts`：queryStudents / getStudentById / updateStudent / updateStudentDetail / deleteStudent / queryStudentsSimple（+createStudent/findDuplicateStudentInCampus/previewTransferCampus/transferStudentCampus 不动，留待批 3/4 统一处理）

### 跨 org 防御
- [x] 单行写操作（update/delete）先 `findFirst(withOrgScope)` 验所有权，再 update by id，确保跨 org 修改抛"线索不存在 / 学生不存在"
- [x] update/delete 不用 updateMany 避免规避 unique 优化和事务回滚
- [x] 间接 caller 3 个修复：`home-summary.collectSalesSummary` / `report-sales-dashboard.getSalesDashboard` / `mini-workbench` 都已传 orgScope

### API 路由 ctx 注入（13 个）
- [x] Admin 9 个：leads/route + leads/[id] + leads/board/counts + leads/today + leads/unfollowed + follow-ups + visits + students/route + students/[id]
- [x] Mini 4 个：wechat/mini/leads/[id] + wechat/mini/leads/board/counts + wechat/mini/leads/today + wechat/mini/leads/unfollowed
- [x] Mini 端 v1 决策：暂传 `{ orgIds: [], orgScopeAll: true }`（销售已被 salesUserId 行级过滤兜底，批 5 统一接入）

### 验证
- [x] tsc --noEmit 0 错
- [x] dev verify 脚本 `scripts/verify-m2-5-batch1-sales-dev.mjs` 32/32 全绿（建 2 测试 org + 各 1 套数据 + 3 种 ctx 跑 service + 自动 cleanup）
- [x] `/api/admin/dev-test-m2-5-batch1-sales` dev-only 端点（含 prod DATABASE_URL 守卫）
- [x] `./deploy.sh prod ssh-deploy` 部署成功
- [x] prod smoke `scripts/verify-m2-5-batch1-sales-prod.mjs` 7/7 全绿（含 dev-test 端点被 prod 守卫拒绝 + 销售线 7 个 API 字段契约 + super_admin orgScopeAll 看到全部）

### 待提交事项
- [x] git commit `feat(franchise): M2.5 批 1 销售线接入 withOrgScope — 15 query 函数 + 13 API 路由 ctx 注入`（12fc2f9）

### v2 修复（Codex stop-time review）— 2026-05-23
- [x] **P0 越权路径**：4 个 POST 端点（leads/students/follow-ups/visits）只接受请求体 campusId 不校验 org 归属 → 攻击者只需知道目标 org 的 campusId 就能跨 org 注入数据。修：`src/lib/org-scope.ts` 新增 `assertCampusOrgAccess(scope, campusId)` helper（按 Campus.organizationId 校验是否在 ctx.orgIds 范围），4 个 POST handler 入口加 assert，跨 org 返回 403「无权操作该校区」
- [x] **P1 update/delete 二步法非原子**：deleteLead / updateStudent / deleteStudent / updateStudentDetail 之前 findFirst 在事务外、update 也不带 organizationId 条件 → TOCTOU 风险 + 不符合 defense-in-depth。修：① `deleteLead` 改 updateMany(withOrgScope) 一条 SQL 完成 ② updateStudent/updateStudentDetail/deleteStudent 全部包事务 + 内部用 updateMany(withOrgScope) 兜底
- [x] **P2 updateLead 学生 update 跨 org 漂移**：之前 `tx.student.update({ where: { id: lead.studentId } })` 假设 lead.studentId 同 org，但若数据漂移就跨 org 写。修：改 `tx.student.updateMany({ where: withOrgScope({ id: lead.studentId, ... }) })` defense-in-depth
- [x] verify 扩 8 个 case（31-38）：assertCampusOrgAccess 5 路径（super/aOnA/aOnB/fake/不存在）+ update/delete 原子性 3 路径（跨 org 拒绝后 DB 实际未变 / deletedAt 仍 null / 同 org 真删生效）
- [x] tsc --noEmit 0 错
- [x] dev verify 40/40 全绿（含 v2 新增 8 case）
- [x] `./deploy.sh prod ssh-deploy` 成功
- [x] prod smoke 7/7 全绿
- [x] git commit `fix(franchise): M2.5 批 1 v2 — Codex stop-time review 修复写入侧 campusId 越权 + update/delete 原子化`（42bb4d3）

### v3 修复（Codex stop-time review 第 2 轮）— 2026-05-23
- [x] **新漏洞 A：mini POST /api/wechat/mini/follow-ups 无 org 防御** — mini staff sales OrgA 构造 body.campusId=OrgB.campus 仍可成功创建 followUp。修：新建 `src/lib/mini-org-scope.ts` 提供 `getMiniOrgScope(ctx): Promise<OrgScopeInput>`（按 mini ctx 派生 — parent/super_admin/hq_* → orgScopeAll=true；其他查 UserOrganization 表），mini follow-ups POST 入口加 `assertCampusOrgAccess(miniOrgScope, body.campusId)`
- [x] **新漏洞 B：admin PUT /api/students/[id] `_type === "salesUser"` 分支 4 处 prisma 直 op 无 org**：① `prisma.lead.findUnique({ where: { studentId } })` 跨 org 命中 ② `prisma.lead.update` 跨 org 改 salesUser ③ `prisma.student.findUnique` 跨 org 拿 campusId ④ `prisma.lead.create` 用跨 org campusId 补建。修：① findUnique→findFirst+withOrgScope ② update→updateMany+withOrgScope ③ student.findFirst+withOrgScope ④ 补建前显式 assertCampusOrgAccess 防 student.campusId 跨 org 漂移
- [x] **新漏洞 C：previewTransferCampus / transferStudentCampus 无 org 防御** — campus_admin 跨 org 用户（UserCampus 允许跨 org 分配）能转其他 org 的 student 到自己 org。修：两个 service 签名加 `orgScope: OrgScopeInput` 必填参数，student/toCampus 都走 withOrgScope 校验，API 路由（GET/POST transfer-campus）传 ctx
- [x] verify 扩 3 个 case（39-41）：previewTransferCampus 跨 org student 拒绝 + 跨 org 目标校区拒绝 + transferStudentCampus 跨 org 拒绝
- [x] tsc --noEmit 0 错
- [x] dev verify 43/43 全绿
- [x] `./deploy.sh prod ssh-deploy` 成功
- [x] prod smoke 7/7 全绿
- [x] git commit `fix(franchise): M2.5 批 1 v3 — Codex stop-time review 第 2 轮：mini POST + admin PUT _type=salesUser + transferStudentCampus 三处越权补漏`（f94f41b）

### v4 修复（Codex stop-time review 第 3 轮）— 2026-05-23
- [x] **v3 副作用回归**：`getMiniOrgScope` 只查 UserOrganization 漏掉 UserCampus 双源 → 普通员工 sales/teacher（M0 backfill 未挂 UserOrganization 但有 UserCampus）调用 mini follow-ups POST 时被 assertCampusOrgAccess 误拒「无权操作该校区」
- [x] **根因**：admin auth.ts 计算 orgIds 是 `UserOrganization.organizationId ∪ UserCampus.campus.organizationId` 双源 union（lessons #181-#187 提到过），普通员工通过 UserCampus 隐式继承 campus 的 orgId；我的 mini 版本只查了第一源
- [x] **次要 bug**：`hq_` 判定用 startsWith 不严谨（未来新增 hq_xxx 角色会被无意纳入），admin 端用严格枚举 `{hq_admin, hq_finance, hq_bd}`
- [x] 修：① mini-org-scope.ts 改双源 union（两表并行 findMany） ② HQ_SCOPE_ROLES 改严格 Set 枚举 ③ 注释说明对齐 auth.ts 的 lessons 沉淀
- [x] verify 扩 6 case（42-47）：① staff sales 仅挂 UserCampus → 必须派生出 orgIds 不被误拒（**v3 误拒回归守卫**） ② 普通员工 + assertCampusOrgAccess(同 org campus) 直通 ③ 普通员工 + assertCampusOrgAccess(跨 org campus) 拒绝 ④ staff + hq_admin scopeRole → orgScopeAll=true ⑤ parent → orgScopeAll=true ⑥ super_admin fast-path 不查 db
- [x] tsc --noEmit 0 错
- [x] dev verify 49/49 全绿
- [x] `./deploy.sh prod ssh-deploy` 成功
- [x] prod smoke 7/7 全绿
- [x] git commit `fix(franchise): M2.5 批 1 v4 — Codex stop-time review 第 3 轮：getMiniOrgScope 双源 union 修复普通员工误拒`

---

## M2.5 批 2：订单线接入 withOrgScope — 2026-05-23

> 对齐 `plan_franchise.md` M2.5 第 2 批（订单线，沿用批 1 节奏）

### 改造范围（5 service / 13 export 函数 / 12 API 路由）
- [x] `order-query.service.ts`：queryOrders / getOrderById / updateOrder / cancelOrder / undoCancelOrder / deleteOrder（CancelOrderContext 扩 orgScope，cron 系统级取消传 orgScopeAll=true）
- [x] `order-crud.service.ts`：createOrder（入口加 assertCampusOrgAccess + ctx.orgScope 透传 calculatePrice）/ resubmitOrder（findFirst+withOrgScope 守卫）
- [x] `order-price.service.ts`：calculatePrice（试算入口加 assertCampusOrgAccess —— 防探测校区档位/教材价格）
- [x] `order-approval.service.ts`：approveOrder / rejectOrder（findFirst+withOrgScope 入口守卫）/ queryPendingApprovals（order 嵌套 withOrgScope）
- [x] `agreement.service.ts`：AgreementScope 扩 orgScope 字段；assertOrderAccessible 第一层 orgScope + 第二层 campusIds/sellerId 三层并行；queryAgreements order 嵌套 withOrgScope

### 跨 org 防御
- [x] 单行写操作（cancelOrder/undoCancelOrder/deleteOrder/updateOrder/resubmitOrder/approve/reject）入口 findFirst(withOrgScope) 验所有权
- [x] cron `expire-payments.ts` cancelOrder 调用补 `orgScope: { orgIds: [], orgScopeAll: true }`（系统级遍历放行）
- [x] mini approvals 路由（GET 列表 + POST [orderId] 审批）走 `getMiniOrgScope(ctx)`

### API 路由 ctx 注入（12 个）
- [x] Admin 9 个：orders/route + orders/[id] + orders/[id]/undo-cancel + orders/[id]/approve + orders/[id]/calc-resubmit + orders/calc-price + orders/pending-approvals + agreements/route + agreements/[id]
- [x] Mini 2 个：wechat/mini/approvals + wechat/mini/approvals/[orderId]（getMiniOrgScope）
- [x] Cron 1 个：lib/cron/expire-payments.ts

### 验证
- [x] tsc --noEmit 0 错
- [x] `/api/admin/dev-test-m2-5-batch2-orders` dev-only 端点（含 prod DATABASE_URL 守卫）
- [x] dev verify `scripts/verify-m2-5-batch2-orders-dev.mjs` 27/27 全绿（建 2 测试 org + 4 订单/2 审批/2 合同 + 3 种 ctx 跑 13 service + 自动 cleanup）
- [x] `./deploy.sh prod ssh-deploy` 成功
- [x] prod smoke `scripts/verify-m2-5-batch2-orders-prod.mjs` 6/6 全绿（dev-test 守卫 + GET orders/agreements/pending-approvals 字段契约 + POST calc-price 守卫不误拒）

### 待提交事项
- [x] git commit `feat(franchise): M2.5 批 2 订单线接入 withOrgScope — 13 函数 + 12 API 路由 ctx 注入`（3deedc3）

### v5 修复（Codex stop-time review 第 4 轮）— 2026-05-23
- [x] **业务回归 A：queryPendingApprovals 隐式加 deletedAt:null 过滤** — batch 2 前的语义是「软删订单的孤儿审批仍可见」；我新加 `order.deletedAt: null` 把孤儿过滤掉了，属隐式行为改动。修：orderWhere 改为 `withOrgScope({}, orgScope)`（super_admin 时不挂 order 嵌套，保持原行为）+ 仅受限用户加 organizationId 过滤
- [x] **语义一致 B：updateOrder 返回值用 findUniqueOrThrow 不带 orgScope** — 守卫已过但接口契约不一致。修：改 `findFirst(withOrgScope({id}, orgScope))` 双层守卫
- [x] **安全降级 C：mini approvals GET + POST 没有 staff-only 校验** — `getMiniOrgScope(parent)` 返回 orgScopeAll=true 让 service 层 org 守卫直通家长，等于把入口防御变形式有效但实际全放行。修：两个端点入口加 `if (ctx.userType !== "staff") return forbidden(...)`，对齐 admin 端审批角色限制
- [x] **风格 D：dev-test endpoint `_ctx` 命名被频繁使用** — 改 `ctx` 消除 unused 警告与一致性瑕疵
- [x] 新增测试 Case25：queryPendingApprovals(super) 仍含 deletedAt 非 null 的 orderA approval（**deletedAt 隐式过滤回归守卫**）
- [x] tsc --noEmit 0 错
- [x] dev verify 28/28 全绿（含 v5 新增 Case25）
- [x] `./deploy.sh prod ssh-deploy` 成功
- [x] prod smoke 6/6 全绿
- [ ] git commit `fix(franchise): M2.5 批 2 v5 — Codex stop-time review 第 4 轮：queryPendingApprovals deletedAt 回归 + updateOrder findFirst + mini approvals staff guard`

---

## M2.5 批 3：财务线接入 withOrgScope — 2026-05-24

> 对齐 `plan_franchise.md` M2.5 第 3 批（财务线，沿用批 1/2 节奏）
> 决策（用户已确认）：完整 5 service 一次推完（finance-payment / finance-refund / finance-misc / deposit / franchise-settlement 跳过—已有更严格 FranchiseSettlementScope）

### v1：service 接入 + API 路由 ctx 注入
- [x] `finance-payment.service.ts`：17 个 export 中 15 个接入 orgScope（webhook handleAlipayNotify/handleWechatNotify 例外，系统级回调无 ctx），新增 `paymentScopeWhere` 3-way OR fallback helper（直列 Payment.organizationId + nested order/deposit.campus）
- [x] `finance-refund.service.ts`：21 个 export 全部接入 orgScope，新增 `refundScopeWhere` OR helper（直列 + nested campus + nested payment.{org|order.org}）+ `orderScopeWhere`
- [x] `finance-misc.service.ts`：5 个 query 函数全部接入 orgScope；queryPaymentApps/createPaymentApp/queryReconciliations 是系统级配置不做隔离（注释说明 M2.6 灰度时再补 reconciliation tradeNo 反查）
- [x] `deposit.service.ts`：6 个函数全部接入 orgScope；Deposit 无 organizationId 直列，统一走 `depositOrgScopeWhere` campus 嵌套；refundDeposit/applyDeposits 用 updateMany + 状态约束原子化
- [x] **跳过 franchise-settlement.service.ts** — 已有更严格的 `FranchiseSettlementScope { isHq, isHqFinance, orgIds, userId } + assertScopeRead`，比 OrgScopeInput 更细颗粒
- [x] 财务 API 路由 ctx 注入（17 个路由：payments × 9 + refunds × 7 + finance/in-flight + supervise-pays × 2 + deposits + payment-apps + reconciliations）
- [x] tsc --noEmit 0 错
- [x] dev-test 端点 `/api/admin/dev-test-m2-5-batch3-finance` 33/33 全绿（含 query × 8 + deposit × 4 + 入口守卫 × 15 + preview × 3 + 原子性 × 1 + fakeCtx × 1 + super_admin × 2）
- [x] `./deploy.sh prod ssh-deploy` 成功
- [x] prod smoke 9/9 全绿（dev-test 403 拒绝 + payments/refunds/class-hour/in-flight/supervise-pays/reconciliations/payment-apps GET 200 字段契约）
- [x] git commit `feat(franchise): M2.5 批 3 财务线接入 withOrgScope — 5 service 全量 + 17 API 路由 ctx 注入`（6129c6d）

### v2 修复（Codex stop-time review 第 5 轮）— 2026-05-24
- [x] **写入侧 column 直查路径漏洞**：6 个 `tx.payment.create` 缺显式 organizationId
      - 事务内 Prisma Extension 不生效（参见 prisma-org-extension.ts 注释），新建 Payment 落 NULL
      - 跨 org 隔离仅靠 nested order/deposit 兜底，column 直查 organizationId 缺失
      - 修复：6 个路径（createOfflinePayment/createOfflineDepositPayment/createWechatPayment/createWechatDepositPayment/createAlipayPayment/createAlipayDepositPayment）显式从 order.organizationId / deposit.campus.organizationId 派生
      - deposit 4 个路径同步加 `include: { campus: { select: { organizationId: true } } }`
- [x] dev verify 36/36 全绿（新增 Case34-36：v2 修复后 Payment.organizationId 直列正确 + fakeCtx 拒绝无半成品）
- [x] tsc --noEmit 0 错
- [x] `./deploy.sh prod ssh-deploy` 成功
- [x] prod smoke 9/9 全绿
- [ ] git commit `fix(franchise): M2.5 批 3 v2 — Codex stop-time review 第 5 轮：6 个 tx.payment.create 显式 organizationId 修复事务内 Extension 不生效漏洞`

## M2.5 批 4：教学线接入 withOrgScope — 2026-05-24

> 对齐 `plan_franchise.md` M2.5 第 4 批（教学线，沿用批 1/2/3 节奏）
> 决策（用户已确认 2026-05-24）：拆 4A/4B 两子批。4A = class/classroom/schedule/homework 核心；4B = remedial/class-hour-*/combination/holiday-conflict（后续）

### 4A v1：教学核心 4 service 接入 + API 路由 ctx 注入
- [x] `class.service.ts`：queryClasses / getClassById / createClass / updateClass / deleteClass / getClassStudents / enrollStudents / unenrollStudent / getAllClassesSimple（9 函数全接入；写入入口 assertCampusOrgAccess，update/delete/enroll/unenroll findFirst 守卫抛"班级不存在"，查询出口 withOrgScope 过滤）
- [x] `classroom.service.ts`：queryClassrooms / createClassroom / updateClassroom / deleteClassroom（4 函数；**Classroom 无 organizationId 直列**，统一走 `classroomOrgScopeWhere` campus 嵌套，与 Deposit 同款）
- [x] `schedule.queries.ts`：querySchedules / getScheduleById / queryHomeworks（class findFirst 守卫返回空）
- [x] `schedule.mutations.ts`：createSchedule / batchCreateSchedules / updateSchedule / cancelSchedule（写入 assertCampusOrgAccess + findFirst 守卫抛"排课不存在"）
- [x] `schedule-attendance.ts`：batchAttendance / modifyAttendance / revokeAttendance（schedule/attendance findFirst 守卫）
- [x] `homework.service.ts`：createHomework / updateHomework / deleteHomework / queryHomeworks / getHomeworkDetail / gradeSubmission / saveAnnotation / getAttachmentForAnnotate 接入；新增 assertHomeworkOrgAccess / assertClassOrgAccess 守卫；**queryHomeworks 改返回空（与 schedule.queries 一致，查询出口不抛错）**；submitHomework/getStudentHomeworks/assertTeacherOwnsAttachment 家长/教师视角不动
- [x] API 路由 ctx 注入（14 个 PC 路由：classes × 4 + classrooms × 2 + schedules × 4 + homeworks × 3 + homework-attachments/annotate；6 个 mini 路由加 getMiniOrgScope）
- [x] tsc --noEmit 0 错
- [x] dev-test 端点 `/api/admin/dev-test-m2-5-batch4a-teaching` 34/34 全绿（含 query × 8 + class 写入守卫 × 6 + classroom × 4 + schedule × 6 + attendance × 3 + homework × 8 + fakeCtx × 2 + schedule.queries 复用 × 1）
- [x] `./deploy.sh prod ssh-deploy` 成功
- [x] prod smoke 7/7 全绿（dev-test 403 拒绝 + classes/classes?simple/classrooms/schedules/homeworks GET 200 字段契约）
- [x] git commit `feat(franchise): M2.5 批 4A 教学核心接入 withOrgScope`（b85a389）

### 4A v2 修复（Codex stop-time review 第 6 轮：跨组织写入守卫不完整）— 2026-05-24
> 根因：写入入口只校验直接 campusId，但用户输入的其他 FK（classId/classroomId/studentId）未做 org 校验，
> 攻击者用自己 org 的合法 campusId 通过校验，却塞入他人 org 的 FK → Extension 按链派生 organizationId 把记录注入受害者 org（或扣减受害者 ClassHour）
- [x] **createSchedule**：只 assertCampusOrgAccess(campusId)，缺 classId org 守卫（与 batchCreateSchedules 不一致）→ 加 class findFirst withOrgScope 守卫 + campus 一致性校验 + classroom 归属校区校验
- [x] **createClass / updateClass**：classroomId（用户输入 FK）未校验归属 → 加 classroom.campusId === 班级校区 校验（隐含同 org）
- [x] **batchAttendance**（高危真·跨组织写入）：schedule 虽 org 守卫，但 records[].studentId 未校验 → 伪造他班/跨 org 学生会触发其 ClassHour 被扣减。加守卫：考勤对象必须是本班在读成员或对本排课有待补课记录（插班补课例外）
- [x] **enrollStudents**：候选 OrderItemPeriod 查询未做 org 过滤 → 给内层 order 加 withOrgScope，防把他人 org 学生的期链接到本班 + 纳入班级名册
- [x] **createHomework / updateHomework**：studentIds（用户输入 FK）未校验 → 限定必须为本班在读成员，外部/他班（含跨 org）学生静默剔除，防给他人 org 学生派发作业造成跨组织泄露
- [x] dev verify 41/41 全绿（新增 Case35-41：createSchedule 跨 org 班级/校区/教室 + createClass/updateClass 跨 org 教室 + batchAttendance 跨 org 学生 + createHomework 剔除外部学生）
- [x] tsc --noEmit 0 错
- [x] `./deploy.sh prod ssh-deploy` 成功
- [x] prod smoke 7/7 全绿（回归确认教学线 GET API 不受守卫影响）
- [x] git commit `fix(franchise): M2.5 批 4A v2 — Codex stop-time review 第 6 轮：补全跨组织写入守卫（classId/classroomId/studentId FK）`（5b2464f）

### 4A v3 修复（Codex stop-time review 第 7 轮：补课例外仍可放行跨组织扣课时）— 2026-05-24
> 根因：v2 的 batchAttendance 守卫用「本班成员 OR 对本排课有待补课记录」放行，但二者都不保证学生在 org 内——
> 历史脏数据可能存在跨 org 的 ClassStudent 行；攻击者也可能让跨 org 学生持有指向本排课的 remedial。
> 一旦放行，Balance.deduct 会扣减该跨 org 学生的 ClassHour（其 org 随学生派生）→ 补课例外成了跨组织扣课时后门。
- [x] **batchAttendance 加 org 边界守卫（step①，安全底线）**：考勤对象本人的 student.campus.organizationId 必须在 scope 内，独立于 member/remedial 业务规则（step②）之前执行，fail-closed
- [x] dev verify 43/43 全绿（Case40 改判「存在跨组织的考勤对象」走 step① + 新增 Case42 同 org 非本班走 step② + **Case43 关键回归：跨 org 学生持 remedial 仍被 step① 拦截**）
- [x] dev-test finally 补 remedial 兜底清理（外键引用 schedule）
- [x] tsc --noEmit 0 错
- [x] `./deploy.sh prod ssh-deploy` 成功
- [x] prod smoke 7/7 全绿
- [x] git commit `fix(franchise): M2.5 批 4A v3 — Codex stop-time review 第 7 轮：batchAttendance 加学生 org 边界守卫，堵补课例外跨组织扣课时后门`（bae31f1）

### 4A v4 修复（Codex stop-time review 第 8 轮：多 org scope 下仍可跨组织扣课时）— 2026-05-24
> 根因：v3 的 step① 用「学生 org ∈ 调用者 orgIds 集合」判定。多 org scope 用户（orgIds=[A,B]）即便能看两个 org，
> 在 A org 排课上给 B org 学生点名时——studentB.org=B ∈ [A,B] 通过 step①，若该生又持指向本排课的 remedial 则 step② 也放行 → 仍跨组织扣课时。
- [x] **step① 改为「学生 org === 排课 org」单值比较**：排课归属 org 取 `schedule.class.campus.organizationId`（单一真理源），
      考勤对象 student.campus.organizationId 必须等于它。不变量与调用者 scope 无关，对 orgScopeAll 也成立；
      学生不存在/org 不匹配一律 fail-closed 拒绝
- [x] dev verify 44/44 全绿（**新增 Case44 关键回归：multiCtx[A,B] 在 scheduleA(A) 给 studentB(B)+持remedial 点名被拒**）
- [x] tsc --noEmit 0 错
- [x] `./deploy.sh prod ssh-deploy` 成功
- [x] prod smoke 7/7 全绿
- [x] git commit `fix(franchise): M2.5 批 4A v4 — Codex stop-time review 第 8 轮：batchAttendance org 守卫改「学生 org===排课 org」单值比较，堵多 org scope 跨组织扣课时`（fa93a76）

### 4A v5 修复（Codex stop-time review 第 9 轮：org 口径与仓库 Schedule.organizationId 不一致）— 2026-05-24
> 根因：v4 的 step① 用 `schedule.class.campus.organizationId` 推导排课归属 org，但全仓（withOrgScope / RLS / getOrgIdBySchedule）
> 实际以 denormalized 的 `Schedule.organizationId` 列为准。两条路径可能漂移（如班级改派校区而 schedule 冗余列未更新）→ 引入第二真理源，存在跨 org 回归。
- [x] **step① org 口径对齐**：`expectedOrgId = schedule.organizationId`（denormalized 列），学生侧用 `student.organizationId`，
      与 withOrgScope/RLS/getOrgIdBySchedule 同一真理源，不再走 class.campus 关系链重新派生
- [x] schedule findFirst include 回退 `{ class: true }`（不再需要 campus 嵌套）
- [x] 确认 prisma-org-extension 从 campusId 派生 Student.organizationId（行 194-196）+ getOrgIdBySchedule 直读 Schedule.organizationId（行 102-103），denormalized 列即 canonical 口径
- [x] dev verify 44/44 全绿（Case42 同 org 非本班学生通过 step① 证明 student.organizationId===schedule.organizationId 列已填充且一致）
- [x] tsc --noEmit 0 错
- [x] `./deploy.sh prod ssh-deploy` 成功
- [x] prod smoke 7/7 全绿
- [x] git commit `fix(franchise): M2.5 批 4A v5 — Codex stop-time review 第 9 轮：batchAttendance org 守卫口径对齐 Schedule.organizationId denormalized 列`（97c5c2c）

### 4A v6 修复（Codex stop-time review 第 10 轮：nullable organizationId 的 null==null 放行）— 2026-05-25
> 根因：v5 的 step① 用 `studentOrgMap.get(sid) !== expectedOrgId` 比较 nullable 列，
> 当排课 org 与学生 org 都为 null（历史/未来未回填脏数据）时 `null !== null` 为 false → 被当成「同 org」放行，
> 叠加成员/补课业务检查放行 → 真扣课时。属于 fail-open 漏洞。
- [x] **step① 改 fail-closed**：拒绝条件改为「学生不存在 || expectedOrgId==null || sOrg==null || sOrg!==expectedOrgId」，
      nullable 列先各自非空再比较，杜绝 null===null 当成相等
- [x] 部署前确认 prod 安全：`docker exec postgres-claude psql` 查 `schedules`/`students` 的 null-org 行均为 0（RLS M1.3 已 backfill），
      fail-closed 不会误伤正常考勤（铁律12 不擅自降级行级过滤的前置核实）
- [x] dev-test 加 Case45：studentA 设为 classA 在读成员 + raw SQL 把 scheduleA.org/studentA.org 双双置 null + superCtx 点名，
      旧实现 null===null 漏过、新实现 fail-closed 拦截；测后恢复 org 冗余列 + 清理临时成员关系
- [x] dev verify 45/45 全绿
- [x] tsc --noEmit 0 错
- [x] `./deploy.sh prod ssh-deploy` 成功
- [x] prod smoke 7/7 全绿
- [x] git commit `fix(franchise): M2.5 批 4A v6 — Codex stop-time review 第 10 轮：batchAttendance org 守卫改 fail-closed，堵 nullable organizationId 的 null==null 跨组织扣课时`

## M2.5 批 4B：教学辅助线接入 withOrgScope — 2026-05-25

> 对齐 `plan_franchise.md` M2.5 第 4 批拆分（4B = remedial/class-hour-*/combination/holiday-conflict）
> 决策（用户已确认 2026-05-25）：① 一次性全做 7 service ② balance/generator 两个内部层补纵深防御（可选 orgScope 参数，传则 fail-closed 强制，不传=系统级兼容既有 cron/订单流调用方）

### 模型 org 归属口径（决定过滤方式）
- **ClassHour**：有 organizationId 直列 + 在 Extension 12 表 → 查询 `withOrgScope`，写入 Extension 自动注入
- **Attendance**：有 organizationId 直列 + 在 12 表 → listPendingAttendances/countPendingAttendances 直接 `withOrgScope`
- **ClassHourLedger**：无直列 → 走 `classHour.organizationId` 关系嵌套
- **ClassHourAdjust**：无直列（campusId 非空）→ 走 `campus.organizationId` 嵌套
- **Remedial**：无直列（campusId nullable，studentId 非空）→ 走 `student.organizationId` 嵌套（Student 有直列 canonical 列，比 nullable campus 更可靠）
- **Combination**：无直列（campusId nullable）→ 走 `campus.organizationId` 嵌套（fail-closed，与 4A classroom 同款）

### 4B v1：7 service 接入 + API 路由 ctx 注入
- [ ] `class-hour-query.service.ts`：queryClassHours（+orgScope 参数 withOrgScope）/ getClassHourById（findUnique→findFirst withOrgScope 守卫）/ getStudentClassHourSummary（withOrgScope）/ queryLedger（classHour 嵌套）/ queryPendingAdjusts（campus 嵌套）
- [ ] `class-hour-adjust.service.ts`（🔴 高危直接动 ClassHour 余额）：createAdjust 校验 classHourId+targetClassHourId org ∈ scope（findFirst withOrgScope 守卫）；reviewAdjust 经 adjust.classHour org 守卫
- [ ] `remedial.service.ts`（Codex v3 点名补课攻击面源头）：createRemedial 校验 attendance/student/targetSchedule org；batchCreateRemedial 校验 targetSchedule+每条 attendance+每个 student org；listRemedials（student 嵌套）；listPendingAttendances/countPendingAttendances（Attendance withOrgScope）；update/complete/cancel findFirst 守卫；Balance.getBalance 串入 orgScope
- [ ] `combination.service.ts`：queryCombinations（campus 嵌套）；createCombination（campusId present 时 assertCampusOrgAccess）；deleteCombination（findFirst campus 嵌套守卫）
- [ ] `holiday-conflict.service.ts`：scanHolidayConflicts（schedule 查询 withOrgScope）；cancelScheduleForHoliday/setScheduleConflictDismissed（findFirst schedule withOrgScope 守卫）
- [ ] `class-hour-balance.service.ts`（纵深防御）：getBalance/getBalanceByDeliveryMode/check/deduct 加可选 orgScope → ClassHour where 注入 organizationId；credit 对解析出的 classHour assert org；默认 undefined=系统级（兼容既有调用方）
- [ ] `class-hour-generator.ts`（纵深防御）：generateClassHoursForOrder/recycleUnconsumedClassHours 加可选 orgScope → assert order.organizationId ∈ scope；默认 undefined=系统级
- [ ] API 路由 ctx 注入：class-hours(GET) + class-hours/[id](GET) + class-hours/[id]/ledger(GET) + class-hour-adjusts(GET/POST) + class-hour-adjusts/[id]/review(POST) + combinations(GET/POST) + combinations/[id](DELETE) + schedule-holiday-conflicts(GET) + schedule-holiday-conflicts/[id](POST) + remedials(GET/POST) + remedials/[id](PATCH/POST) + remedials/batch(POST) + remedials/pending(GET)
- [x] tsc --noEmit 0 错
- [x] dev-test 端点 `/api/admin/dev-test-m2-5-batch4b-teaching-aux` 35/35 全绿（query × 11 + adjust 守卫 × 3 + remedial 守卫 × 9 + combination × 4 + holiday-conflict × 4 + balance/generator 纵深防御 × 4）
- [x] `./deploy.sh prod ssh-deploy` 成功
- [x] prod smoke 7/7 全绿（dev-test 403 + class-hours/class-hour-adjusts/combinations/remedials/pending-count/holiday-conflicts GET 字段契约）
- [x] git commit `feat(franchise): M2.5 批 4B 教学辅助线接入 withOrgScope`

### 4B v2 修复（Codex stop-time review 第 11 轮：reviewAdjust + holiday import 两处 fail-open）— 2026-05-25
> 与 attendance v3-v6 同类：守卫了入口记录但未守卫「实际被改的资源」
- [x] **finding 1 reviewAdjust**：原只用 campus.organizationId 守卫 adjust 入口，但实际被扣减的 `classHour`（line 111）与配对 `pairedCH`（line 159）用 findUnique 无 org 校验 → 跨 org 脏数据（adjust.campus 在 scope 但 classHourId 指向他人 org ClassHour）经审批扣减他人课时。改 findFirst + withOrgScope：primary 跨 org 直接 throw，paired 跨 org 跳过写入（均杜绝跨 org 写）
- [x] **finding 2 importPresetHolidays**：未校验 `campusId` 归属 → campus_admin 可传他人 org campusId 创建校区私有假期。加 `assertCampusOrgAccess`（campusId 非空时，置于 getPresetsByYear 之前）
- [x] dev-test 加 Case36（adjustDirty: campusA 入口 + classHourB 目标 → reviewAdjust(aCtx) 拒绝）+ Case36b（classHourB 余额未被改动二次确认）+ Case37（importPresetHolidays campusB 拒绝）
- [x] dev verify 38/38 全绿 + tsc 0 错 + prod ssh-deploy + prod smoke 7/7 全绿
- [x] git commit `fix(franchise): M2.5 批 4B v2 — Codex stop-time review 第 11 轮：reviewAdjust classHour org 守卫 + holiday import campusId 守卫`
- [x] ~~待办（举一反三，非 4B 范围）~~ → **已完成（2026-05-25）见下方 settings 域补遗**

### 举一反三补遗：holiday CRUD org 隔离（settings 域）— 2026-05-25
> 用户确认「请去做」。Holiday 无 organizationId 直列 + campusId **可空**（全局假期 campusId=null），读/写 org 语义需区分：
> - **读**（queryHolidays）：受限用户见「本 org 校区私有假期 + 全局假期」；orgScopeAll 直通
> - **写**（create/update/delete）：受限用户仅能操作「本 org 校区私有假期」，**不能创建/改/删全局假期**（全局影响所有 org，仅 orgScopeAll 可碰）
- [x] `holiday.service.ts`：新增 `holidayWriteOrgWhere`（campus.organizationId 嵌套，全局假期天然排除）；queryHolidays 加 orgScope（campusId 过滤与 org 边界都是 OR → 各自装进 AND 数组防互相覆盖；受限用户探测他人 org campusId 时 AND 叠加后交集仅剩全局 → fail-safe）；createHoliday 加守卫（campusId 非空→assertCampusOrgAccess，空→仅 orgScopeAll）；updateHoliday/deleteHoliday 加 findFirst 入口守卫 + update 改 campusId 时校验新归属
- [x] 路由 ctx 注入：`holidays/route.ts`（GET/POST）+ `holidays/[id]/route.ts`（PUT/DELETE）
- [x] dev-test 端点 `/api/admin/dev-test-holiday-crud-org` + `verify-holiday-crud-org-dev.mjs` 16/16 全绿（query×3 含 fail-safe + create×4 + update×5 含改 campusId 拒绝 + delete×4 含全局拒绝）
- [x] tsc 0 错 + `./deploy.sh prod ssh-deploy` + `verify-holiday-crud-org-prod.mjs` 3/3 全绿（dev-test 403 + GET 无回归 + campusId 路径不崩）

---

## M2.5 批 5：mini 端统一接入 withOrgScope（M2.5 收口）— 2026-05-24

> 对齐 plan_franchise.md 第 17/433 行「后端查询 RLS 按 Organization 自动过滤」
> 决策（用户已确认 2026-05-24）：① SchoolIn 由单租户期「突破销售行级看全公司」收敛为「突破销售个人行级、但不越 org 边界」（销售看本 org 跨校区同学，看不到别家加盟商）② mini 6 处 orgScopeAll=true 占位换真实 getMiniOrgScope ③ 其余 mini 读取（my-classes/my-students/homeworks/approvals）天然受 teacher/parent 行级兜底，本批仅审计不改

### 🔴 P0：listClassmates 跨 org 泄露（批 1 漏掉）
- [x] `schoolin.service.ts:listClassmates` 加 `orgScope: OrgScopeInput` 形参 → withOrgScope 注入 sameClassWhere + otherWhere（Student.organizationId 直列）。修前：学校/班级选择器已 org 过滤，但最终拉学生名单的 classmates 对全 org 敞开 → admin + mini 双端任意销售可见所有加盟商学生

### mini 6 处占位 → getMiniOrgScope(ctx)
- [x] `leads/[id]`（getLeadById）/ `leads/board/counts` / `leads/today` / `leads/unfollowed`
- [x] `schoolin/schools` / `schoolin/classes`

### classmates 两端补传 orgScope（修 P0 调用侧）
- [x] admin `schoolin/classmates`：`{ orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll }`
- [x] mini `schoolin/classmates`：`getMiniOrgScope(ctx)`

### 审计不改（行级兜底已安全）
- [x] my-classes / my-students / homeworks* / approvals*：teacher 只关联本 org 班级、parent 只关联本 org 学生，跨 org 无关联；写入侧 org 防御批 2/4 已做

### 验证
- [x] tsc --noEmit 0 错
- [x] dev-test 端点 `/api/admin/dev-test-m2-5-batch5-mini` + `verify-m2-5-batch5-mini-dev.mjs` 13/13 全绿（建 2 org 共用同校 + listSchools/listClassesBySchool/listClassmates 三出口 super/aScope/fakeScope + Case9/10 P0 回归守卫 sameClass/otherClasses 跨 org 不可见）
- [x] `./deploy.sh prod ssh-deploy` 成功 + prod smoke `verify-m2-5-batch5-mini-prod.mjs` 7/7 全绿（dev-test 403 + SchoolIn schools→classes→classmates 链路 200 双段契约 same=7/other=13 + lead 看板 today/unfollowed/counts 字段契约，需先取真实 campusId）
- [x] git commit

---

## M3-A 第五批：加盟商运营看板（HQ 视角）— 2026-05-21

> 对齐 `plan_franchise.md` 5.3 节遗留 — 总部视角整体经营仪表盘
> 决策（用户已确认）：① 嵌入 settlements 页顶部 Tab（不增路由）② status≥2 才入图（保守口径，status=1 单独黄牌 KPI）③ 加 from/to month picker

- [x] schema: `franchiseDashboardQuerySchema` + `recentMonthsWindow` + `enumerateMonths` helper
- [x] service: `src/services/franchise-dashboard.service.ts` — 4 query 并行 + JS 二维聚合 + 30s 内存缓存
- [x] API: `GET /api/admin/franchise/dashboard?from&to` — withAuth + orgScopeAll 守卫
- [x] UI: `dashboard-tab.tsx` — 5 KPI + 12 月堆叠面积图 + 分润占比 donut + Top10 横向条形 + 月结状态 pie + 异常告警 timeline + month picker
- [x] settlements `page.tsx` 顶部加 Tabs（HQ 双 trigger 默认 dashboard、加盟商单 table）
- [x] tsc --noEmit 0 错
- [x] dev verify 11/11 全绿（字段契约 + status=1 不入图 + status≥2 入图金额精确 + Top10 排序 + pending KPI + anomaly timeline + 加盟商 403 + 远期窗口空数据 + 非法 from + from>to）
- [x] prod deploy（./deploy.sh prod ssh-deploy）
- [x] prod smoke 8/8（admin orgScopeAll=true + 字段契约 + 远期空 + 非法 from + from>to + UI Tab 双 trigger + 默认 dashboard 选中 + table 切换）
- [x] **v6 Codex stop-time review 修复**：单 settlement 触发 = HQ N 行 + 加盟商 M 行 Notification（per-user createMany），timeline 显示 N+M 次重复 + KPI「近 30 天异常告警」算的是 raw 行数。修：按 `relatedId='anomaly:<settlementId>'` JS 端去重 + 多 take 200 行避免去重后不足 30 + KPI anomaly_count 用 dedup 后口径
  - [x] dev verify 13/13（新增 Case9 多收件人 4 行 → timeline 1 条 + Case10 KPI anomaly_count 用 dedup 口径）
  - [x] prod 重新部署 + smoke 8/8

## M3-A 第四批：加盟商营收异常告警（同比/环比 ±20%）— 2026-05-21

> 对齐 `plan_franchise.md` 5.3 节遗留 — 异常营收告警

- [x] service: `src/services/franchise-revenue-anomaly.service.ts` — detect + 双端通知 + 批量入口
- [x] cron: `src/lib/jobs/definitions/franchise-revenue-anomaly.ts` `0 3 1 * *`（紧接月结 02:00 后）
- [x] catalog 注册 + `docs/cron-catalog.md` 同步 + 变更日志
- [x] SystemConfig 两个可热调 key：`franchise_anomaly.threshold` 默 0.2 / `franchise_anomaly.base_amount_cents` 默 100000
- [x] tsc --noEmit + check:cron-catalog 双绿
- [x] dev verify 7/7（含双触发命中/幂等/dryRun/阈值守卫/基数守卫/非法 payload/远期空扫描）
- [x] prod deploy（./deploy.sh prod ssh-deploy）
- [x] prod smoke 6/6（纯 dryRun + 远期 periodMonth，零副作用零通知零数据写入）

## P2 修复：月结 cron 与通知链路 — 2026-05-21

- [x] 复用月份校验，拒绝非法手动 `periodMonth` payload
- [x] `ALREADY_EXISTS` 分支补查并幂等补发缺失的 pending 通知
- [x] 统一截断月结通知标题，确保 `Notification.title` 不超过 200 字符
- [x] 补 status=1 守卫：非待确认月结不再补发过期 pending 通知（Codex stop-time review v1）
- [x] 验证脚本三段式断言 + waitForJobInList 返回值守卫，杜绝误通过（Codex stop-time review v2/v3）
- [x] 删除死代码 `src/lib/notifications/notify-franchise-users.ts`（业务调用全清）
- [x] 扩展 dev/prod 验证脚本覆盖三处修复点
- [x] 运行 `npx tsc --noEmit`
- [x] 运行 dev 验证脚本（26/26 全绿）
- [x] 执行 `./deploy.sh prod ssh-deploy` 并确认服务健康（由 Claude 主程接管完成）
- [x] 运行 prod smoke 验证脚本（13/13 全绿）

## M2.3 + M2.4 加盟商管理 UI（B 完整闭环方案）— 2026-05-22 草案

> 决策（用户已确认 2026-05-22）：方案 B 完整闭环 — 列表 + 详情页 4 tab（基本信息/成员/校区/合同）
> 状态：**spec 草案，待用户确认两个关键决策点后开工**

### ⚠️ 摸底重大发现（2026-05-22）— B 方案 95% 已落地（lessons #141 半成品模式再现）
现有代码已实现：
- ✅ `src/schemas/{organization,user-organization,franchise-agreement}.ts` 三套 schema + SCOPE_ROLES 单一来源
- ✅ `src/services/{organization,user-organization,franchise-agreement}.service.ts` 三套 service
- ✅ `/api/{organizations,user-organizations,franchise-agreements}` 三套 API + `/api/franchise-agreements/[id]/terminate`
- ✅ `Settings → 加盟商` tab（superAdminOnly）下挂 3 sub-tab：
  - `franchise-organizations-sub-tab.tsx` — Organization CRUD（含 HQ 守卫、校区数、关联用户数、BD 对接）
  - `franchise-authorizations-sub-tab.tsx` — UserOrganization 管理
  - `franchise-agreements-sub-tab.tsx` — FranchiseAgreement CRUD（含七牛 PDF 上传完整闭环 294 行）
- ✅ sidebar 加盟分润入口已在；Settings 已有 superAdminOnly 加盟商 tab 入口

**真正缺的**：
- ❌ **校区分配 UI** — 删除加盟商时只提示「先转移校区」，没有"把 HQ 校区划给加盟商"的入口
- ❌ 现有 settings 平铺 3 sub-tab 而非原 spec 的「列表 + 详情页 4 tab」（架构差异）

### 关键决策点（用户已确认 2026-05-22）
- [x] **D1 franchisee 互划权限**：仅 HQ↔franchisee — 划入候选源 = HQ 名下 campus；移出 = 收回 HQ。代理互划 = 商业事故，走 SQL 应急
- [x] **D2 加盟合同 PDF 范围**：七牛直传闭环（复用 lessons #146 私有 Bucket 直签架构 — `lib/qiniu.ts` 已有 helper）+0.5 天

### 任务清单（按阶段分解）

#### 阶段 1 — 准备（0.5 天）✅
- [x] scopeRole 枚举源单一化：复用 `src/schemas/user-organization.ts` 已有 SCOPE_ROLES 单一来源（zod enum，无需新建）
- [x] 互斥规则：service 层 + dialog 层双重校验 hq_* 必须挂 HQ / franchisee_* 必须挂 franchisee

#### 阶段 2 — Organization CRUD（1.5 天）✅
- [x] service/schema/API 复用现有 `src/services/organization.service.ts` + `/api/organizations`（M2.3 已落地）
- [x] 新增 `GET /api/organizations/[id]` 单详情（详情页 fetch）
- [x] 列表页 `/admin/franchise/organizations/page.tsx`：row click → 详情页 + 编辑/删除按钮 stopPropagation
- [x] sidebar 入口「加盟商管理」（superAdminOnly + icon=Building2）+ ROUTE_TITLES + DYNAMIC_TITLES 注册

#### 阶段 3 — 详情页骨架 + 基本信息 tab（0.5 天）✅
- [x] `/admin/franchise/organizations/[id]/page.tsx` 4 tab Tabs（基本信息/成员管理/校区分配/加盟协议；HQ 时后两个 disabled）
- [x] `basic-info-tab.tsx` 4 卡（业务标识/法人财税/联系信息/加盟期限）+ 编辑复用 OrganizationFormDialog（HQ 编辑按钮 disabled）
- [x] 顶部返回按钮 + name + Badge（type direct/franchisee + status 活跃/停用）

#### 阶段 4 — 成员管理 tab（1 天）✅
- [x] service `listUserOrganizations(filter?)` 扩 orgId 过滤；API `/api/user-organizations?organizationId=xxx` 同步
- [x] `members-tab.tsx` 复用 UserOrganizationFormDialog（扩 `lockedOrg` prop 跳过 org picker + 按 org.type 过滤 scopeRole）
- [x] 解绑确认 Dialog + HQ.hq_admin 提醒保护文案

#### 阶段 5 — 校区分配 tab（1 天）✅
- [x] service 加 `reassignCampusOrganization(campusId, targetOrgId)` + `listCampusesByOrganization(orgId)`；status=1 + Extension cache 失效双校验
- [x] API: `PATCH /api/admin/campuses/[id]/organization`（isSuperAdmin 守卫）+ `GET /api/admin/campuses/by-organization`（franchise:read + 行级 orgIds 兜底）
- [x] 决策 D1 落实：HQ↔franchisee 单向；franchisee 互划 + same-org 重派均拒绝
- [x] `invalidateCampusOrgCache(campusId)` helper 调用避免 Extension 60s 缓存窗口踩坑
- [x] `campuses-tab.tsx` HQ 模式只读 + 加盟商模式「+ 划入 HQ 校区」Dialog（radio 选 HQ 候选）+「移出回 HQ」AlertDialog + 历史数据保护 banner

#### 阶段 6 — 加盟合同 tab（1 天 — D2 决策影响）✅
- [x] service/schema/API/dialog 全复用现有 M2.4 落地；`listFranchiseAgreements(filter?)` 扩 orgId 过滤
- [x] `agreements-tab.tsx` 复用 FranchiseAgreementFormDialog（七牛直传完整闭环 lessons #146 复用 + lockedOrg prop）+ TerminateDialog
- [x] HQ 模式渲染「加盟协议仅对加盟商生效」空态
- [x] D2 落实：七牛直传完整闭环（form-dialog 内 ref+useState 已就位 294 行）

#### 阶段 6.5 — 废弃 Settings → 加盟商 tab（新增）✅
- [x] git mv 4 dialog 文件到 `_components/`：organization-form-dialog / user-organization-form-dialog / franchise-agreement-form-dialog / franchise-agreement-terminate-dialog
- [x] 抽 `_components/types.ts` 放共享 `FranchiseAgreementRow` 类型（原在 sub-tab 文件里）
- [x] 删 settings 4 个旧 sub-tab：franchise-tab + organizations-sub-tab + authorizations-sub-tab + agreements-sub-tab
- [x] 改 settings/page.tsx：删 FranchiseTab import + 1 处 TabsTrigger + 1 处 TabsContent
- [x] 6 处 import 路径从 `@/app/(dashboard)/settings/...` 改为 `./_components/...` 或 `../_components/...`

#### 阶段 7 — dev verify（1 天）✅
- [x] `scripts/verify-franchise-orgs-ui-dev.mjs` 14/14 全绿（含 cleanup）：
  - Organization 单详情 GET / 不存在 404
  - by-organization HQ 53 校区 + Extension 默认 HQ 派生
  - 重派 HQ→franchisee 成功 + DB 验证 + 缓存失效后 by-organization 含校区
  - same-org 拒绝 + franchisee↔franchisee 拒绝（D1）+ 回收 franchisee→HQ 成功
  - user-organizations/franchise-agreements orgId 过滤生效
  - UI: 列表渲染 + row click 跳详情 + 4 tab 全可点 + HQ 校区分配/加盟协议 disabled
  - 越权 sales 403 跳过（dev 无 sales01 账号）
  - tsc --noEmit 全绿

#### 阶段 8 — prod smoke（0.5 天）✅
- [x] `scripts/verify-franchise-orgs-ui-prod.mjs` 9/10 全绿（不创建任何 prod 数据）：
  - admin 登录 + 列表/单详情/by-organization/user-orgs 过滤/agreements 列表字段契约
  - UI 列表 + HQ 详情 4 tab + sidebar 入口 + settings 旧 tab 已下线
  - sales 越权 case 跳过（prod 无 sales01）

#### 阶段 9 — deploy + commit（0.5 天）
- [x] `./deploy.sh prod ssh-deploy` 完成（迁移/种子/镜像清理全绿）+ prod smoke 9/10 全绿
- [x] commit `feat(franchise): M2.3+M2.4 加盟商管理 UI（B 完整闭环）— 4 tab CRUD + 成员/校区/合同 + 七牛 PDF 直传`（aadd013）
- [x] **v2 修复** commit `fix(franchise): M2.3+M2.4 v2 — Codex stop-time review 修复 lockedOrg 模式 organizationId 被 useEffect 误清空`（9d8926e）

**累计：~1 天**（B 原方案重构因 95% 已落地，实际重写量很小，主要是 UI 编排 + dialog 迁移 + verify）

---

## M4 加盟商离场移交（Franchise Termination & Handoff） — 2026-05-22 草案

> 对齐 `plan_franchise.md` §6.2 — 加盟模式改造收尾闭环
> 决策（用户已确认 2026-05-22）：
> - **D1 触发**：terminate 同事务 fire-and-forget — terminate handler 创建 DataExportJob(status=0) 推 BullMQ Worker 异步跑
> - **D2 格式**：xlsx 6 sheet（students/orders/payments/refunds/class_hours/contracts），exceljs 流式写
> - **D3 通知**：仅 HQ 财务平台内通知（Notification 表 + 顶部铃铛 red dot）；不发微信/邮件
> - **D4 30 天下线**：cron `franchise-account-deactivator` 每天 03:00 扫 Organization.status=0 且 terminatedAt > 30 天，批量 User.status=0
> - **D5 A/B**：v1 不做老 vs 新对比，走标准 dev/prod verify

### 摸底确认（已就位依赖）
- ✅ `DataExportJob` 表 M0 已建（status / format / filePath / fileSize / rowCount / expiresAt 全字段）
- ✅ `src/lib/qiniu.ts` 服务端 `uploadFile(Buffer, contentType, folder)` + `signPrivateUrl(key, expires)` 已就位
- ✅ BullMQ + Redis 框架 + catalog + docs 同步校验机制成熟（8 个 job 已上线）
- ✅ `notify-hq-finance.ts` / `notify-admins.ts` 抽象层已抽出
- ✅ exceljs ^4.4 + xlsx ^0.18.5 已装
- ✅ `POST /api/franchise-agreements/[id]/terminate` 是自然 hook 点（M2.4 已落地）

### 任务清单（按阶段分解）

#### 阶段 1 — service 与 schema（0.5 天）✅
- [x] schema 新增 `dataExportJobCreateSchema`（organizationId + scope + format + requestedBy）+ `listDataExportJobsSchema`（organizationId 过滤）
- [x] `src/services/data-export.service.ts`：
  - `createDataExportJob(input)` — 写 DataExportJob status=0 + 入队 BullMQ
  - `listDataExportJobs(filter)` — orgScope + 倒序
  - `getDataExportJobDownloadUrl(id)` — 验所有权 + signPrivateUrl(filePath, 604800) 7 天有效
- [x] **关键 service** `exportFranchiseData(orgId, jobId)` — Worker 入口：
  - 6 query 顺序拉数据（含 Student / Order + OrderItem + OrderItemPeriod / Payment / Refund / ClassHour / Agreement）
  - exceljs `WorkbookWriter` 流式写 zip 内 .xlsx（避免 OOM）
  - BigInt 字段统一 `.toString()` 防 JS Number 精度溢出（lessons 沉淀点）
  - 上传到七牛 `franchise-exports/{orgId}/{timestamp}.xlsx`
  - 写回 DataExportJob.status=2 + filePath + fileSize + rowCount + completedAt + expiresAt（+7 天）
  - 失败：status=3 + errorMessage

#### 阶段 2 — BullMQ job 注册（0.25 天）✅
- [x] `src/lib/jobs/definitions/franchise-data-export.ts` — handler 调 exportFranchiseData
- [x] `catalog.ts` 注册 `{name:"franchise-data-export", schedule:null/manual, owner, idempotencyKey:'job:{jobId}', handler}` —— manualTriggerable=true，无 cron schedule
- [x] `src/lib/jobs/definitions/franchise-account-deactivator.ts` —— D4 cron `0 3 * * *`，扫 Organization.status=0 + terminatedAt < now-30d，批量 User.status=0 + 写 hq_finance 平台内通知
- [x] `docs/cron-catalog.md` 追加 2 任务表格行 + 变更日志（铁律 20）
- [x] `npm run check:cron-catalog` 本地预验证
- [x] **v3 追加** `src/lib/jobs/definitions/franchise-data-export-sweeper.ts` — Codex stop-time review 沉淀：sweeper 兜底扫描长期挂起任务

#### 阶段 3 — terminate API hook（0.25 天）✅
- [x] 改 `terminateFranchiseAgreement` service：tx 内 update agreement → 同事务调 `createDataExportJob(orgId, scope='full', format='xlsx', requestedBy=ctx.userId)`
- [x] 改 Organization.status=0（合同终止时联动）
- [x] 写 hq_finance 平台内通知「{orgName} 合同已终止，数据导出已入队」+ relatedType='data_export' + relatedId=jobId
- [x] tx 内只入队、不真跑（Worker 异步消费），避免长事务

#### 阶段 4 — API + 权限（0.5 天）✅
- [x] `GET /api/admin/data-exports?organizationId=xxx` — withAuth franchise:read + orgScope 守卫（加盟商只看自家）
- [x] `GET /api/admin/data-exports/[id]/download` — 验所有权 + 302 重定向到七牛签名 URL
- [x] `POST /api/admin/data-exports`（手动入口）— withAuth franchise:write + 守卫 organizationId 必须是已 terminate 的加盟商 + 幂等（30 分钟内同 orgId 拒绝二次）

#### 阶段 5 — HQ 财务后台 UI（0.5 天）✅
- [x] `/admin/franchise/organizations/[id]` 新增第 5 tab「数据移交」（仅 type=franchisee 显示），HQ 模式 disabled
- [x] tab 内 DataExportJob 列表（时间/scope/format/状态徽标/大小/下载按钮）
- [x] 顶部「立即导出」按钮（已 terminate 才显示；触发 POST /api/admin/data-exports）
- [x] 列表「下载」点击调 download API（302 跳七牛签名 URL，浏览器直下）

#### 阶段 6 — dev verify（0.5 天）✅
- [x] `scripts/verify-franchise-data-export-dev.mjs` 11+ case：
  - 创建测试加盟商 + 1 学生 + 1 订单（已支付）
  - 终止合同 → 验证 DataExportJob 入队 status=0 + Organization.status=0
  - 等 Worker 完成 → 验证 status=2 + filePath 非空 + fileSize > 0 + rowCount > 0
  - 七牛 GET 签名 URL → 200 + Content-Type=application/vnd.openxmlformats... + Content-Length 匹配 fileSize
  - 下载文件 → exceljs 读 6 sheet 全到位 + students sheet 含测试学生
  - BigInt 字段（如 grossAmountCents）写出后是字符串非 Number
  - 越权：加盟商 A 用 token 访问加盟商 B 的 jobId 应 403
  - cron deactivator 跑（手动构造 terminatedAt=31 天前）→ 加盟商 User.status=0
  - cleanup（删 DataExportJob / Organization / 测试数据 / 七牛文件）

#### 阶段 7 — prod smoke（0.25 天）✅
- [x] `scripts/verify-franchise-data-export-prod.mjs` 6+ case 只读：
  - admin 登录 + /api/admin/data-exports 字段契约
  - cron catalog 含 `franchise-data-export` + `franchise-account-deactivator`
  - /admin/jobs 列表两个 job 可见 + 状态正常
  - UI: HQ 加盟商详情页第 5 tab「数据移交」存在 + 加盟商 type 显示 / HQ disabled
  - 不创建任何 prod 数据 + 不触发任何真实导出

#### 阶段 8 — deploy + commit（0.25 天）✅
- [x] tsc --noEmit 0 错 + check:cron-catalog 通过
- [x] `./deploy.sh prod ssh-deploy`
- [x] prod smoke 全绿
- [x] commit `feat(franchise): M4 加盟商离场移交 — terminate 同事务建 Job + BullMQ 异步 xlsx 导出 + 30 天自动停用`（d4dbce3）
- [x] **v2 修复** commit `fix(franchise): M4 v2 — Codex stop-time review 三 BLOCK + attemptsMade off-by-one 修复`（d52ab01）
- [x] **v3 修复** commit `fix(franchise): M4 v3 — Codex 三轮 stop-time review 修复终止流程并发/原子/导出口径`（a690286）

**累计预估：~3 天**（远小于 plan 估的 2 周，因为依赖全就位）

### 已明确不在本期范围
- ❌ 邮件通知（D3 未选；后续若需走 nodemailer + SMTP 单独立项）
- ❌ 微信订阅消息（D3 未选；模板 ID 需加盟商在公众号后台申请，本期跳过）
- ❌ sqldump 双格式（D2 选 xlsx；如加盟商技术团队提需求再加 +0.5 天）
- ❌ Playwright A/B 双轨（D5 v1 不做）
- ❌ DataExportJob 失败重试（首版不做，失败仅状态置 3 + errorMessage 写库，财务手动触发重跑）

---

## ⭐ 加盟模式改造（Franchise Mode v1） — 2026-05-20 启动规划

> 详细方案: [tasks/plan_franchise.md](./plan_franchise.md)
> 状态: **草案待审批** — 严禁在用户明确批准前编写任何代码

- [x] **M0 准备** — schema + migration + backfill 脚本（2026-05-20 dev 全绿）
  - [x] M0.1 schema.prisma 加 5 张新表（Organization / FranchiseAgreement / FranchiseSettlement / UserOrganization / DataExportJob）
  - [x] M0.2 14 张表加 organizationId? 冗余列（Campus + CourseSku 带 FK；12 张业务表纯冗余）
  - [x] M0.3 migration `20260520120000_add_organization_layer` 生成 + dev 应用 + db:check-drift 全一致
  - [x] M0.4 admin API `/api/admin/backfill-organization-layer`（dry-run + execute，含 Payment 孤儿兜底 + Refund 从 payment 兜底）
  - [x] M0.5 verify script `verify-backfill-organization-layer-dev.mjs` 9/9 全绿（HQ Org 单例 + 5278 行业务表回填 + course_skus 保持 null + 一致性抽查）
- [x] **M1 数据层** — 已完整上线（lessons #181-#187 沉淀 7 条）
  - [x] M1.1 Prisma Client Extension auto-derive organizationId（`src/lib/prisma-org-extension.ts` 13 模型 + 全局接入 `src/lib/prisma.ts`）
  - [x] M1.2 ❌ **NOT NULL 路径被否决**（lessons #182：TS 类型连锁炸 70+ 处）→ 改用 `monitor-organization-null` cron 每小时扫 13 表 NULL 告警 super_admin
  - [x] M1.3 PG RLS migration（`20260520210000~210200` 三件套：policy + ems_app 非 super role + null-safe `IS DISTINCT FROM`）+ `src/lib/prisma-rls.ts` helper（withOrgScope/withRlsBypass/activateOrgScopeInTx），`ENABLE_RLS=false` 默认关，fail-open
  - [x] M1.4 backfill API `/api/admin/backfill-organization-layer` + `/api/admin/backfill-user-organization`
- [x] **M2 应用层** — 已完整上线（checkbox 回填于 2026-05-27，原标记陈旧 lessons #141）
  - [x] M2.1 `getOrgScope/withOrgScope/assertOrgAccess` helper（`src/lib/org-scope.ts`）+ withAuth 暴露 `orgScopeAll`
  - [x] M2.2 dev-test 路由（`/api/admin/dev-test-org-scope`）+ scopeRole 校验（lessons #186 #187 沉淀）
  - [x] M2.3 **Organization CRUD UI** — `/admin/franchise/organizations` 列表/详情 4 tab CRUD + 启停（commit aadd013 + Codex v2 9d8926e；sidebar.tsx:40「加盟商管理」superAdminOnly 入口）
  - [x] M2.4 **UserOrganization 绑定 UI** — 组织详情「成员」tab + user-organization-form-dialog（分配 organization + scopeRole hq_admin/hq_finance/org_admin/org_finance；commit aadd013）
  - [x] M2.5 全仓 service 渐进接入 `withOrgScope`（批 1-3 + 2A~2E 共 63+ 处请求路径事务收敛，见下方 M2.5/M2.6 详细章节）
  - [x] M2.6 `ENABLE_RLS=true` 灰度 → 阶段 0~6 全完成，policy 已改 deny-by-default（commit a265d4e，详见 plan_m26_rls.md）
- [x] **M3 财务体系** — 已完整上线（M3-A 第一~第五批）
  - [x] M3.1 月结 cron + UI（第一~第三批）
  - [x] M3.2 异常告警同环比 ±20%（第四批）
  - [x] M3.3 HQ 运营看板（第五批 + v6~v9 修复）
- [x] **M4 数据移交 + 收尾** — DataExportJob + 离场流程（已完整上线，commits d4dbce3 → d52ab01 → a690286 三轮 Codex stop-time review；Playwright A/B 按 D5 决策本期不做）

**关键决策（用户已确认 2026-05-20）**:
- 业务形态 = 区域代理（一加盟商多校区） → 必须引入 Organization 层
- 资金流 = 加盟商自收 + 月结分润 → 复用 CampusPaymentApp 合规
- 数据所有权 = 共有（双向） → 新建 DataExportJob + 合同明文
- 小程序品牌 = 单一品牌（白牌 SaaS） → 不做多 AppId

---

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
- [x] 严格按顺序执行 `排班` -> `上课` -> `扣课时费` 流程 ✅ 完整闭环
- [x] 挖掘排班冲突检测的 API 逻辑 ✅
- [x] 分析课时余额变化逻辑与退课/请假返还机制 ✅
- [x] 产出 `research_education.md` ✅ 已完成
- [x] 产出 `./output/schema/education.md` ✅ 已完成
- [x] Git 提交并触发强制审批卡点 ✅ Commit: 8b7563d

### 任务 4.4：数据模型推演
- [x] 为所有发现的实体生成规范化的 Schema 文档 ✅ `output/schema/full_schema.md`
- [x] 绘制完整的 ER 图（Mermaid 格式）✅
- [x] Git 提交 ✅ Commit: d6de640

### 任务 4.5：提交《系统深度审计报告》
- [x] 汇总所有研究成果 ✅ `system_audit_report.md`
- [x] 用户审批通过 ✅

### 任务 4.6：Phase 1 二次审查（全面补漏）
- [x] 完成全部审查任务 ✅ `second_pass_audit_report.md`
- [x] Git 提交 ✅ Commit: 41688f6

## Phase 2：架构设计与实现

### 阶段 2.1：项目脚手架与基础设施 ✅ 已完成
- [x] Next.js 15 App Router + TypeScript + Tailwind CSS v4
- [x] Docker Compose (PostgreSQL 16 + Meilisearch 1.11)
- [x] shadcn/ui 组件库 (Button, Input, Label, Card, Select, Dialog, DropdownMenu, Badge, Separator, Avatar, Tabs, Table, Textarea)
- [x] Prisma Schema (~40张表, 10大模块) — 验证通过
- [x] Auth.js (Credentials Provider, JWT 策略)
- [x] 核心库: prisma.ts, auth.ts, money.ts, permissions.ts, api-response.ts
- [x] Dashboard 布局 (侧边栏 + 顶栏 + 校区切换器)
- [x] 10个模块页面路由占位
- [x] 登录页面
- [x] Zod 验证 Schema (lead, student, follow-up, visit, common)
- [x] 种子数据脚本 (角色/校区/用户/课程分类/字典)
- [x] 校区列表 API
- [x] 构建验证通过 (next build ✅)

### 阶段 2.2：线索管理 CRUD + 学生管理 CRUD ✅ 已完成
- [x] 通用 DataTable 组件 + 分页 (data-table.tsx, data-table-pagination.tsx)
- [x] 通用 Form 组件 (form.tsx — shadcn/ui)
- [x] 通用 hooks (use-fetch.ts, use-campus.ts)
- [x] 线索 service 层 (lead.service.ts: CRUD + 搜索 + 分页 + 事务)
- [x] 线索 API Routes (GET/POST /api/leads, GET/PUT/DELETE /api/leads/[id])
- [x] 线索列表页 (DataTable + 搜索筛选 + 跟进阶段过滤)
- [x] 线索创建/编辑弹窗 (React Hook Form + Zod)
- [x] 线索详情页 (/marketing/[id] — 信息卡片 + Tabs)
- [x] 沟通记录 service + API + 列表组件 + 创建弹窗
- [x] 到访管理 service + API + 列表组件 + 创建弹窗
- [x] 学生 service 层 (student.service.ts: CRUD + 搜索 + 详情含7关联)
- [x] 学生 API Routes (GET/POST /api/students, GET/PUT/DELETE /api/students/[id])
- [x] 学生列表页 (DataTable + 搜索 + 创建/编辑弹窗)
- [x] 学生详情页 (7 Tab: 基本信息/线索/课时/订单/考勤/钱包/勋章)
- [x] 构建验证通过 (next build ✅ 23路由)

### 阶段 2.3：订单与课程 ✅ 已完成
- [x] 课程分类/CRUD (course.service.ts + API + products 页面)
- [x] 课程 Zod Schema (course.ts: createCategorySchema, createCourseSchema, createSkuSchema, courseQuerySchema)
- [x] 订单 Zod Schema (order.ts: createOrderSchema, orderQuerySchema, priceCalcSchema)
- [x] 订单 service 层 (order.service.ts: CRUD + 价格计算引擎)
- [x] 价格计算引擎 (4层优惠: 组合优惠→优惠券→优惠码→调价→钱包抵扣)
- [x] 订单 API Routes (GET/POST /api/orders, GET/PUT/DELETE /api/orders/[id])
- [x] 价格预览 API (POST /api/orders/calc-price)
- [x] 确认支付 API (POST /api/orders/[id]/confirm-payment — 自动生成课时+Ledger)
- [x] 订单列表页 (Table + 筛选 + 确认支付/取消操作)
- [x] 订单创建页 (/orders/create — 选学生+课程+优惠码+调价+价格预览)
- [x] 订单详情页 (/orders/[id] — 基础信息+价格摘要+课时账户+订单项+优惠明细)
- [x] 课时 Zod Schema (class-hour.ts: classHourQuerySchema, createAdjustSchema, reviewAdjustSchema, ledgerQuerySchema)
- [x] 课时 service 层 (class-hour.service.ts: 查询+调整+审核+Ledger写入+转课配对)
- [x] 课时 API Routes (GET /api/class-hours, GET /api/class-hours/[id], GET /api/class-hours/[id]/ledger)
- [x] 课时调整 API (POST /api/class-hour-adjusts, POST /api/class-hour-adjusts/[id]/review)
- [x] 课时管理页面 (Table + Ledger日志弹窗 + 调整申请弹窗)
- [x] 构建验证通过 (next build ✅)

### 阶段 2.4：教务管理 ✅ 已完成
- [x] Zod Schema (class.ts: 教室/班级/排课模板/排课/考勤/作业 Schema)
- [x] 教室 Service (classroom.service.ts: CRUD + 关联检查)
- [x] 班级 Service (class.service.ts: CRUD + 教师关联 + 简要列表)
- [x] 排课 Service (schedule.service.ts: 含3维冲突检测 + 批量排课 + 模板生成)
- [x] 考勤 Service (批量点名事务: 考勤记录 + 扣课时 + Ledger写入)
- [x] 作业 Service (创建 + 关联学生 + 学生提交)
- [x] API: classrooms CRUD, classes CRUD, schedules CRUD + batch + attendance, homeworks CRUD
- [x] 班级排课页面 (Tabs: 班级管理 + 教室管理, 含创建/编辑/删除)
- [x] 班级详情页 (/classes/[id]: 基础信息 + 排课列表 + 排课模板 + 新增排课)
- [x] 3维冲突检测: 教师冲突/教室冲突/班级冲突（同日同时段）
- [x] 构建验证通过 (next build ✅ 42路由)

### 阶段 2.5：支付与财务 ✅ 已完成
- [x] Zod Schema (finance.ts: 支付/退款/钱包/支付应用/监管/对账 Schema)
- [x] 财务 Service (finance.service.ts: 支付创建+模拟支付+退款+钱包充值+监管审核+对账)
- [x] 模拟支付流程 (支付成功→更新订单→生成课时→写Ledger→扣钱包)
- [x] API: payments CRUD + simulate, refunds CRUD + confirm, wallets GET/POST
- [x] API: payment-apps GET/POST, supervise-pays GET + review, reconciliations GET
- [x] 财务管理页面 (3 Tab: 支付管理+钱包管理+监管核对)
- [x] 构建验证通过 (next build ✅)

### 阶段 2.6：优惠与合同 ✅ 已完成
- [x] Zod Schema (promotion.ts: 组合优惠/优惠券模板/发放/优惠码批量生成/合同 Schema)
- [x] 优惠 Service (promotion.service.ts: 组合优惠CRUD+优惠券发放+优惠码批量生成+合同管理)
- [x] 优惠码生成 (crypto.randomBytes(4) 8字符HEX + 去重)
- [x] API: combinations CRUD, coupon-templates GET/POST, coupons GET + issue
- [x] API: promotion-codes GET + batch POST, agreements CRUD + sign
- [x] 优惠管理页面 (3 Tab: 组合优惠+优惠券模板+优惠码, 含批量生成弹窗)
- [x] 修复 Prisma JSON 类型兼容 (formDataJson as Prisma.InputJsonValue)
- [x] 构建验证通过 (next build ✅)

### 阶段 2.7：高级功能与迁移 ✅ 已完成
- [x] 数据报表 Service (report.service.ts: 概览统计+线索漏斗+订单分布+考勤分布)
- [x] 报表 API (GET /api/reports)
- [x] 报表页面 (12指标卡片 + 3详细数据表格: 线索漏斗/订单状态/考勤统计)
- [x] 系统设置 Service (settings.service.ts: 校区/用户/角色/字典 CRUD)
- [x] 设置 API (users GET/POST, roles GET, dictionaries GET, campuses POST)
- [x] 设置页面 (4 Tab: 校区+用户+角色+字典, 含新增弹窗)
- [x] Dockerfile (多阶段构建: deps→builder→runner, standalone 输出)
- [x] docker-compose.prod.yml (PostgreSQL+Meilisearch+App, 仅绑定 127.0.0.1)
- [x] deploy.sh (build/up/down/restart/migrate/logs/status/deploy 命令)
- [x] .dockerignore + .env.example 更新
- [x] next.config.ts 启用 standalone 输出
- [x] 旧数据迁移脚本 10 个 (scripts/migrate-legacy/)
  - utils.ts: 通用工具(金额转换/时间转换/分批处理/ID映射)
  - 01_system: Campus/User/Role/Dictionary
  - 02_students: Student/StudentDetail/StudentFace/MemberUser
  - 03_leads: Lead/FollowUp/Visit
  - 04_products: CourseCategory/Course/CourseSku
  - 05_orders: Order/OrderItem/Agreement (含金额符号统一)
  - 06_payments: Payment/Refund/PaymentApp/Wallet
  - 07_class_hours: ClassHour/ClassHourAdjust + Ledger 重建(含对账修正)
  - 08_classes: Classroom/Class/Schedule/Attendance/Homework (含时间格式转换)
  - 09_promotions: Combination/CouponTemplate/PromotionCode (含元→分转换)
  - 10_finance: SupervisePay/ReconciliationRecord
  - run-all.sh: 全量执行入口
- [x] tsconfig.json 排除 scripts 目录
- [x] 构建验证通过 (next build ✅)

### 阶段 3：测试 ✅ 已完成
- [x] Vitest 配置 (vitest.config.ts + package.json scripts)
- [x] 单元测试 7 个文件，112 个测试全部通过:
  - money.test.ts: 金额格式化(分↔元、legacyToFen、浮点精度)
  - api-response.test.ts: 分页解析+校区隔离
  - schemas.test.ts: Zod Schema 验证(分页/金额/手机号/订单/排课/优惠码)
  - migrate-utils.test.ts: 迁移工具(金额转换/时间转换/deleted转换/调整类型映射)
  - conflict-detection.test.ts: 排课3维冲突检测(时间重叠+教师+教室+班级+已取消跳过+编辑排除)
  - class-hour-ledger.test.ts: 课时Ledger一致性(恒等式校验+转课守恒+FIFO+完整生命周期)
  - price-calculation.test.ts: 价格计算引擎(4层串联优惠+钱包抵扣+边界保护)
- [x] 构建验证通过 (next build ✅)

### 阶段 4：集成服务 ✅ 已完成
- [x] Meilisearch 全文搜索集成
  - meilisearch.ts: 客户端单例 + 索引常量 (STUDENTS/LEADS/ORDERS)
  - search.service.ts: 索引初始化 + 全量同步 + 全局跨索引搜索 + 单条增量更新
  - API: GET /api/search?q=&campusId=, POST /api/search/sync
  - global-search.tsx: 全局搜索下拉组件(防抖+分类结果)
  - Lead 通过 student 关联获取 name/mobile
- [x] Cloudflare R2 文件上传集成
  - r2.ts: S3Client (Cloudflare R2 兼容)
  - upload.service.ts: 直传 + 预签名URL + 删除, 10MB限制
  - API: POST /api/upload (FormData 直传 或 JSON 预签名)
- [x] 构建验证通过 (next build ✅, 112 tests ✅)

---

## 待办：下一步工作

### 阶段 4.5：本地开发环境 + 生产环境部署 ✅ 已完成
- [x] docker-compose.dev.yml（postgres-claude:20432 + meilisearch-claude:20700 + tunnel-claude）
- [x] docker-compose.prod.yml 重写（-claude 命名 + 21xxx 端口 + memory limits）
- [x] 删除旧 docker-compose.yml
- [x] Dockerfile 修改（npm ci 含 devDeps + wget 健康检查）
- [x] /api/health 健康检查端点
- [x] 环境变量拆分（.env.development + .env.production 模板）
- [x] deploy.sh 重写（./deploy.sh [dev|prod] {命令}）
- [x] .gitignore + .dockerignore 更新
- [x] INSTRUCTIONS.md 追加部署章节（8-11节）
- [x] tasks/todo.md 更新

### 阶段 4.6：RBAC 权限管理落地 ✅ 已完成
- [x] Schema: 新增 UserCampus 多对多关联表，User/Campus 关联修改
- [x] Auth: authorize/jwt/session callback 携带 roles + campusIds
- [x] next-auth.d.ts: Session/JWT 类型扩展
- [x] with-auth.ts: API 权限包装器（函数重载支持有/无动态路由参数）
- [x] permissions.ts: 补充 reports:read, agreements:read/write
- [x] 56 个 API 路由文件套 withAuth() 权限包装器
- [x] use-auth.ts: 前端权限 Hook (can/hasCampusAccess)
- [x] sidebar.tsx: 菜单权限过滤 + 真实用户名显示
- [x] campus-switcher.tsx: 使用 ?simple=true 由后端按权限过滤
- [x] header.tsx: 显示真实用户名
- [x] layout.tsx: 包裹 SessionProvider
- [x] settings page: 用户管理增强（username/password/角色多选/校区多选/编辑）
- [x] settings.service.ts: createUser/updateUser 支持 password + campusIds
- [x] seed.ts: 同步写入 UserCampus 关联
- [x] checkbox.tsx: 新增 shadcn Checkbox 组件
- [x] 迁移文件生成 + 数据库重置 + 种子数据验证（24 条 UserCampus）
- [x] 构建验证通过 (next build ✅)

### 阶段 4.7：权限细化 + 用户/校区管理增强 ✅ 已完成
- [x] useMutation React 18 Strict Mode bug 修复（mountedRef 未重置导致所有 mutation 返回 null）
- [x] 用户管理：新增删除功能（AlertDialog 确认 + 软删除 + RBAC 权限控制）
- [x] 用户管理：状态列改为乒乓按钮（启用/停用直接切换，不能停用自己）
- [x] 用户停用立即生效（jwt callback 每次请求校验用户状态，停用/删除用户立即踢下线）
- [x] 校区管理：状态列改为乒乓按钮
- [x] 校区管理：新增操作列（编辑 + 删除），编辑弹窗回填数据
- [x] 校区管理：新增/编辑表单增加联系人、联系电话字段
- [x] 校区管理 API：新增 PUT（更新）和 DELETE（软删除）handler
- [x] 校区管理 Tab 仅超级管理员可见
- [x] 用户管理 Tab 仅超级管理员和校区管理员可见
- [x] 角色排序调整：前台(sort:4) ↔ 财务(sort:5)，全局统一为 超管→校区管→课程顾问→教师→前台→财务
- [x] 权限细化：settings:write 扩展为 [super_admin, campus_admin]
- [x] campus_admin 用户管理限制：
  - 只能看到自己管辖校区的用户（API 层 campusIds 过滤）
  - 只能管理 sales/teacher/receptionist 角色的用户
  - 不能管理 super_admin/campus_admin/finance 角色的用户
  - 角色选择器只显示可分配角色，校区选择器只显示管辖校区
  - 无权编辑的用户：状态显示为静态 Badge，编辑/删除按钮隐藏
- [x] API 后端权限校验（users route handlePost/handlePut/handleDelete 全部增加 campus_admin 角色+校区范围校验）
- [x] service 层 queryUsers 支持 campusIds 多校区过滤
- [x] seed.ts + 数据库角色 sort 值更新
- [x] permissions.ts ROLES 常量顺序调整

### 阶段 5：生产就绪
- [ ] Logto 认证集成（替换 Auth.js Credentials → Logto OIDC，生产微信登录）
- [x] ~~Sentry 错误追踪（SDK 集成 + 源码映射 + Tunnel 代理）~~（已取消：2026-06-14 决定不接入）
- [x] ~~Umami 网站统计（嵌入脚本 + 自定义事件埋点）~~（已取消：2026-06-14 决定不接入）
- [x] Playwright E2E 测试 ✅
  - playwright.config.ts: Chromium, webServer 自动启动, storageState 认证复用
  - auth.setup.ts: 登录并持久化认证状态
  - 01-login.spec.ts: 登录流程(页面展示/错误提示/成功跳转) — 3 测试
  - 02-leads.spec.ts: 线索管理(加载/搜索/新增线索完整流程) — 4 测试
  - 03-students.spec.ts: 学生管理(加载/新增/搜索/查看详情) — 4 测试
  - 04-orders.spec.ts: 订单管理(列表/筛选器/创建页跳转/表单元素) — 4 测试
  - 05-classes.spec.ts: 班级排课(Tab切换/新增教室/新增班级弹窗) — 5 测试
  - 06-class-hours.spec.ts: 课时管理(加载/筛选器) — 2 测试
  - 07-finance.spec.ts: 财务管理(Tab切换/钱包充值弹窗/监管核对) — 4 测试
  - 08-reports-settings.spec.ts: 报表+设置(页面加载/Tab切换) — 3 测试
  - 09-navigation.spec.ts: 导航(10个路由全部可访问/布局验证) — 2 测试
  - npm scripts: test:e2e, test:e2e:ui, test:e2e:headed
- [x] Playwright A/B 双轨对比验证 ✅
  - ab.setup.ts: 旧系统登录(API优先+UI回退) + 认证状态持久化
  - helpers/: legacy-auth(登录), legacy-nav(导航), screenshot(截图+manifest), legacy-selectors(ElementPlus选择器), report-generator(HTML报告)
  - 01-dashboard.ab.spec.ts: 首页对比(1测试)
  - 02-leads.ab.spec.ts: 线索管理对比(列表+表单+新增, 3测试)
  - 03-students.ab.spec.ts: 学生管理对比(列表+详情, 2测试)
  - global-teardown.ts: manifest→HTML对比报告(base64内嵌截图, 左右布局)
  - 8/8 测试全部通过, 7组截图对比, 2MB HTML报告
  - npm scripts: test:e2e:ab
- [x] 性能优化 ✅
  - next.config.ts: poweredByHeader=false, compress=true, R2 remotePatterns
  - layout.tsx: Viewport 导出, metadata.title.template, robots noindex
  - middleware.ts: X-Content-Type-Options/X-Frame-Options/Referrer-Policy 安全头
  - marketing/page.tsx: window.location → router.push (避免全页刷新)
  - marketing/page.tsx + students/page.tsx: Dialog 组件 next/dynamic 懒加载 (students -35% JS)
  - use-fetch.ts: AbortController 超时控制(15s) + 请求竞态取消 + 组件卸载清理
  - api-response.ts: 统一 Cache-Control: private, no-cache, no-store 头
- [ ] 旧数据迁移执行与验证
- [x] 系统使用手册 ✅ `docs/user-manual.md` (完整手册: 系统概述+超管指南+5角色操作指南+附录)

### 阶段 4.8：分页修复 + 校区数据扩充 ✅ 已完成
- [x] 分页"下一页"按钮末页禁用修复（8处）
  - settings/page.tsx: 用户管理 + 字典管理（2处）
  - promotions/page.tsx: 组合优惠 + 优惠券模板 + 优惠码（3处）
  - finance/page.tsx: 支付记录 + 钱包 + 监管核对（3处）
  - 每处修复：添加 `disabled={page >= Math.ceil(total / 20)}` + 页码显示 `{page} / {totalPages}`
  - 已正确的页面（无需修改）：orders, classes, classes/[id], class-hours, marketing(DataTable), students(DataTable)
- [x] 校区种子数据扩充至 50 个（覆盖东莞/深圳/广州/佛山四城）
  - 关联用户自动扩展：50 销售 + 100 教师 + 350 教室

### 阶段 4.9：凭证修改安全机制 ✅ 已完成
- [x] Schema: User 新增 `credentialVersion Int @default(0)` 字段
- [x] Service: updateUser 中检测 username/password 变更时 `credentialVersion` 自增
- [x] API: handlePut 拦截 admin 账号登录名修改（返回 403）
- [x] Auth: jwt callback DB 校验中比对 credentialVersion，不一致则标记 disabled 强制登出
- [x] Auth: authorize 时将 credentialVersion 写入 JWT token
- [x] 前端: 编辑 admin 用户时登录名字段 disabled（灰色不可编辑）
- [x] 前端: 编辑用户时登录名字段可见可编辑（admin 除外）
- [x] 规则总结:
  - admin 账号：仅可修改密码，登录名锁死（前端+后端双重保护）
  - 修改登录名或密码后，目标用户最迟 60 秒内被踢下线重新登录
  - 多设备登录同时失效（credentialVersion 全局生效）
  - 修改昵称/手机号等非凭证字段不影响登录状态
- [x] 被重置密码后强制改密机制
  - Schema: User 新增 `mustChangePassword Boolean @default(false)`
  - Service: 他人重置密码时自动设 `mustChangePassword=true`（admin 除外）
  - Auth: session 携带 mustChangePassword 标记
  - API: `POST /api/auth/change-password`（密码规则：6位+字母+数字，两次确认）
  - 新页面: `/change-password`（独立于 Dashboard 布局，无法跳过）
  - PasswordGuard 组件: Dashboard layout 中拦截，mustChangePassword 时强制跳转改密页
  - 改密成功后 `mustChangePassword=false` + `credentialVersion++`，自动跳转登录页

### 阶段 4.10：角色数据行级过滤 + 前台权限扩展 ✅ 已完成
- [x] 新建 `src/lib/data-scope.ts`：`getDataScope()` 根据角色返回 all/campus/sales/teacher
- [x] `permissions.ts`：receptionist 权限扩展（16 处添加，除 settings:read/write 外等同 campus_admin）
- [x] Schema 修改：student +salesUserId / order +sellerId / class +teacherUserId
- [x] Service 修改（5 文件）：
  - student.service.ts: WHERE +`lead: { salesUserId }`
  - order.service.ts: WHERE +`sellerId`
  - class.service.ts: WHERE +`teachers: { some: { userId } }`
  - follow-up.service.ts: WHERE +`createdById`
  - visit.service.ts: WHERE +`createdById`
- [x] API Route 修改（7 文件）：leads/students/orders/follow-ups/visits → sales 过滤；classes/schedules → teacher 过滤
- [x] 不改动模块：courses/categories/skus（校区级可读）、class-hours（关联太深）、promotions（校区级可读）
- [x] TypeScript 编译通过（零错误）
- [x] RBAC 回归测试 24/24 通过
- [x] 全量 E2E 测试 64/65 通过（仅 perf-check 失败，与本次改动无关）

## 学生信息增强：学校管理 + 年级级联 + 班级 + 住宅小区

- [x] Step 1: Prisma Schema + Migration（School 模型、StudentDetail 重构）
- [x] Step 2: Backend（school schema + service + API route）
- [x] Step 3: 前端组件（popover/command/GradeCascader/ResidentialCombobox/SchoolSelect）
- [x] Step 4: 设置页改造（SchoolsTab + 侧边栏权限放开 + Tab 权限调整）
- [x] Step 5: 学生表单改造（学校信息区域 + 编辑回填）
- [x] Step 6: 学生详情页更新（显示新字段）
- [x] Step 7: 年级自动升级脚本（cron-grade-promotion.ts）
- [x] Step 8: 验证（tsc ✓ | RBAC 24/24 ✓ | E2E 64/65 ✓）

## 功能优化与增强

### 钱包功能移除 ✅ 已完成
- [x] 全栈移除钱包相关功能（Wallet 模型保留但代码层清除）
- [x] 订单创建页移除钱包抵扣逻辑
- [x] 价格计算引擎移除钱包抵扣层
- [x] 财务页面移除钱包管理 Tab
- [x] 学生详情页移除钱包 Tab
- [x] E2E 测试更新（63/63 通过）

### 课程分类树形选择器 ✅ 已完成
- [x] 课程创建/编辑弹窗中分类下拉改为树形结构（父分类加粗、子分类缩进+└前缀）

### 教材自动添加 ✅ 已完成
- [x] 订单创建页：选择课程 SKU 后按 `Math.floor(totalPeriod / 40)` 自动计算教材数量
- [x] 自动查找 categoryType="material" 的商品
- [x] 添加/移除课程项时自动更新教材数量

### 学校管理重构：SchoolDict 统一数据源 + CampusSchool ✅ 已完成
- [x] Step 1: Prisma Schema 变更（删除 School → 新增 CampusSchool + SchoolDict 唯一约束 + Campus.city 必填）
- [x] Migration: 20260315100000_school_to_campus_school（清除旧数据 + Campus.city 回填）
- [x] Step 2: Backend（school.ts schema 重写 + CampusSchool service + campus-schools API + school-dicts import API + CSV 模板下载）
- [x] Step 3: 前端（SchoolsTab → CampusSchool 管理 + SchoolDictSection 增加导入 + CampusesTab city 必填 + SchoolSelect 重写 + student 表单/详情页适配）
- [x] Step 4: 删除旧文件（schools/route.ts + import-school-dict.ts）
- [x] TypeScript 零错误验证

### 微信集成准备 ✅ 已完成
- [x] 架构规划: 服务号(推送通知) + 小程序(业务功能)
- [x] 环境变量模板: .env.development + .env.production 添加微信/支付凭证占位

### 容器部署修复 ✅ 已完成
- [x] standalone 模式修复: `next start` → `node .next/standalone/server.js`
- [x] 静态文件复制: `cp -r public .next/standalone/ && cp -r .next/static .next/standalone/.next/`
- [x] docker-compose.dev.yml command 更新

### 微信服务号推送 + 小程序审批 ✅ 已完成
- [x] Step 1: Schema 变更 — User 新增 wechatUnionId/wechatMpOpenId/wechatMiniOpenId + WechatNotification 模型
- [x] Step 2: 微信基础库 `src/lib/wechat.ts` — access_token 缓存 + 模板消息 + 带参二维码 + code2Session + 签名验证
- [x] Step 3: 服务号回调 + 扫码绑定 — callback/route.ts + wechat-bind.service.ts + bind-qrcode/unbind/bind-status API
- [x] Step 4: 审批通知推送 — wechat-notification.service.ts + order-crud/order-approval 触发点
- [x] Step 5: Web 端 — 用户列表微信列 + 编辑弹窗绑定二维码/解绑
- [x] Step 6: 小程序认证 — mini-auth.ts JWT + login/binduser/approvals API
- [x] Step 7: Taro 小程序 — ems-mini/ (login/approval-list/approval-detail/mine)
- [x] TypeScript 零错误 + 单元测试 111/111 通过

### Phase B：审批阻塞订单流转 ✅ 已完成
- [x] Service: `confirmPayment()` 新增 approvalStatus 检查（待审批/已拒绝阻止支付）
- [x] Service: `createPaymentForOrder()` 新增 approvalStatus 检查
- [x] Service: `simulatePaymentSuccess()` 新增 approvalStatus 检查
- [x] Service: `cancelOrder()` 新增 approvalStatus 检查（待审批时禁止取消）
- [x] UI: 订单详情页 — 待审批显示提示 Badge，隐藏支付/取消按钮
- [x] UI: 订单列表页 — 待审批/拒绝时隐藏操作按钮 + 状态列显示审批 Badge
- [x] E2E: 新增审批阻塞测试（详情页 UI + API 错误返回）
- [x] TypeScript 零错误 + E2E 74 passed 0 failed

### Phase C：审批拒绝后编辑重提交 ✅ 已完成
- [x] Schema: 新增 `resubmitOrderSchema`（discountPolicyIds + discountPolicyAmounts + remark）
- [x] Service: `resubmitOrder()` — 校验 status=0/approvalStatus=3 → 重算价格 → 更新订单+订单项 → 替换 OrderDiscount/DiscountLog → 删除旧审批/创建新审批 → 微信通知
- [x] API: `PUT /api/orders/[id]` 新增 `_action: "resubmit"` 分支
- [x] API: `POST /api/orders/[id]/calc-resubmit` — 基于现有订单项+新策略重算价格预览
- [x] UI: 订单详情页 `ResubmitDialog` — 订单项只读 + 优惠政策选择 + 价格预览 + 提交
- [x] UI: approvalStatus===3 时显示"编辑重提交"按钮
- [x] Service: `getOrderById` 查询增加 `discountPolicyId` 字段返回
- [x] E2E: 新增重提交 UI + API 测试
- [x] 全流程验证：创建→拒绝→calc-resubmit→resubmit→approvalStatus回到1
- [x] TypeScript 零错误 + E2E 74 passed 0 failed

### Phase D：课时退款审批流 ✅ 已完成
- [x] Schema: `Refund` 扩展 `refundType/studentId/courseId/campusId/refundPeriods/plan/approvalStatus/approverId/approvedAt/approveComment/operatorId`（paymentId 改为可选）
- [x] Service: `previewClassHourRefund` / `createClassHourRefundRequest`（冻结 FIFO plan 快照）/ `approveClassHourRefund`（按快照执行扣减 + REFUND Ledger）/ `rejectClassHourRefund` / `queryClassHourRefunds`
- [x] API: `POST /api/refunds/class-hour` 预览 + `?submit=1` 创建（classes:write），`PATCH /api/refunds/[id]?action=approve|reject`（finance:write）
- [x] UI ①: 学生课时 Tab 汇总卡「退课」按钮 + 预览/提交弹窗
- [x] UI ②: 财务管理「退款审批」Tab + 审批弹窗（查看 FIFO 计划 + 通过/拒绝）
- [x] UI ③: 订单详情页只读「退款记录」卡（按 classHourId 交集汇总本订单涉及课时/金额）
- [x] Balance Service 集成：`calculateRefund`（FIFO createdAt asc）+ `executeRefund`（冻结计划扣减）
- [x] tsc --noEmit 零错误 + 容器重启 Ready

### Phase E：PC 端音视频压缩上传（方案 D 混合策略）✅ 已完成
- [x] `src/lib/compress-audio.ts` — lamejs 音频压缩（Web Audio API 解码 + MP3 64kbps mono 22050Hz 编码）
- [x] `src/lib/compress-video.ts` — FFmpeg.wasm 视频压缩（懒加载，720p MP4 CRF28 + AAC 64kbps）
- [x] `src/types/lamejs.d.ts` — lamejs TypeScript 类型声明
- [x] `src/lib/upload.ts` — smartUpload 集成压缩策略 D：音频>2MB 压缩，视频>10MB 压缩（需 SharedArrayBuffer），其余直传
- [x] `src/components/homework/homework-editor.tsx` — 进度条两阶段显示（"压缩中" + "上传中"），UploadTask 增加 stage 字段
- [x] 依赖安装：lamejs@1.2.1, @ffmpeg/ffmpeg@0.12.15, @ffmpeg/util@0.12.2
- [x] tsc --noEmit 零错误 + 容器重启 Ready + Playwright 验证音频/视频上传通过

### TODO：R2 孤立文件定时清理（后续迭代）
- 现状：删除作业（软删除）或编辑作业移除媒体时，R2 上的文件不会被删除，会产生孤立文件
- 待做：
  - 定时任务（cron）扫描 R2 中 `homework/` 前缀下的所有文件
  - 对比 `HomeworkAttachment` 表中的 `fileKey`，找出无引用的孤立文件
  - 孤立文件保留 30 天宽限期后自动删除（防止误删）
  - 可选：R2 Lifecycle Rules 自动清理未完成的 multipart upload（7 天）
  - 考虑日志记录和告警

### 学生重名校验 + Toast 位置 + 学生转校区 + 生产种子合并 ✅ 已完成 (2026-04-30)
- [x] 同校区学生重名校验：`findDuplicateStudentInCampus` + `createStudent`/`updateStudent`/`createLead`/`updateLead`
- [x] Toast 位置: `top-right` → `top-center`（含 closeButton/expand/字号优化）
- [x] 新增 `StudentCampusTransfer` 审计模型 + Migration `20260430000000`
- [x] 转校区 service: `previewTransferCampus` / `transferStudentCampus`（同名拦截 + 改名 + 未完成订单/课时强提示 + 同步 Lead.campusId/清空 salesUserId/清空 StudentDetail.campusSchoolId + 写审计）
- [x] 转校区 API: `GET/POST /api/students/[id]/transfer-campus`（仅 super_admin/campus_admin，campus_admin 跨校区需双校区权限）
- [x] 学生详情页转校区按钮 + `transfer-campus-dialog.tsx`（同名提示+输入新姓名 / 未完成订单提示+确认勾选 / 备注）
- [x] 扩充 `seed-prod.cjs`：6 角色 + admin（已存在跳过密码）+ class_level 字典 12 条 + 优惠政策 7 条（全幂等）
- [x] `deploy.sh`: ssh-deploy 末尾追加 `seed-prod.cjs` 幂等同步
- [x] 部署验证：生产 12 条 class_level + 7 条 discount_policies 全部就位
- [x] 端到端验证：创建同名→拦截 / 转校区预检命中同名 / 不传 newName 拦截 / 改名转入成功 / Toast 位置 top-center 确认

### 课程状态 toggle + 紧凑价格展示 ✅ 已完成 (2026-05-01)
- courses-list-section：状态 Badge 改为乒乓按钮（上架↔下架），含二次确认 + 影响说明
- courses-list-section：SKU 价格紧凑显示按双档/单档分支（¥A/¥B / ¥A（仅标准档）/ ¥B（仅优惠档）/ —（未配置））
- /api/courses?simple=true：从 successDict 改为 success（去掉 5min 缓存），避免 toggle 后订单创建端仍显示下架课程
- 端到端验证：上架/下架 toggle → 订单创建 SKU 列表实时变化 ✓
- 后端 / schema 已就绪（getAllCoursesSimple 早就过滤 status=1，updateCourse 已支持 status）
- lessons.md #95 新增：加 toggle 前必须把对应 simple API 的 successDict 改回 success

### SKU 可售校区双层设计（按档位 + 精准白名单）✅ 已完成 (2026-05-01)
- Schema 改动：`CourseSku.price` Int → Int?；`CourseSku.priceB` 已是 Int?；新增 `availableCampusIds Json?`；`CourseSkuPeriodTemplate.tuition` Int → Int?；`textbookPrice` 也 nullable
- Migration `20260501000000_sku_optional_pricing` ALTER COLUMN DROP NOT NULL
- Zod schema：`applySkuRules` 共用 refine（至少一档非空 + 启用档位时期金额必填）
- order-price-builders 按校区档位选档：选到 null 报错「未配置 X 档价格」；白名单非空时校验 campusId 命中
- 订单创建页 SKU 列表 `isSkuAvailable(sku, priceTier, campusId)` 过滤；不可售 SKU 不显示
- sku-form-sheet UI：标准价/优惠价均改为非必填（双向 placeholder「留空表示 X 档校区不销售」）；启用/禁用联动期学费输入；底部加「可售校区」多选（默认空 = 按价格档位推导）
- courses-sku-dialog/courses-list-section：null 价显示「—」
- 端到端验证（生产）4/4：仅优惠档 SKU 创建、标准档下单拦截、优惠档下单成功且期金额 ¥9900、白名单仅含 A 校区 → B 校区下单拦截、A 校区下单成功

### 转校区强制指定新校区课程顾问（sales）✅ 已完成 (2026-04-30)
- 之前设计是"清空 Lead.salesUserId 让新校区接手"，结果学生转入后无主，新校区销售看不到
- 改为：弹窗加「新校区课程顾问」必填下拉，选项按目标校区过滤（`/api/users?simple=true&roleCode=sales&campusId=xxx`）
- 后端 transferStudentCampus 接收 `newSalesUserId`：校验 user 必须属于目标校区且为 sales 角色，写入 Lead.salesUserId（无 lead 则补建）
- 端到端验证：缺字段拦截、错校区 sales 拦截、正常流程成功并正确写入 Lead.salesUserId

### Bug 修复：seed-prod.cjs 不再覆盖用户修改的角色名/字典 ✅ 已修复 (2026-04-30)
- 根因：扩充 seed-prod.cjs 时 `prisma.role.upsert({ update: { name, description, sort } })` 每次部署都把用户改过的角色名覆盖回硬编码默认值
- 修复：`seedRoles` 和 `seedClassLevels` 改为"已存在就跳过"（findUnique → 存在则 continue），仅在数据库缺失时才插入默认值
- 部署日志可见：`✅ 角色: 新增 0，已存在保留 6` 而非旧版的"幂等同步"覆盖
- Playwright 验证：改名→重跑 seed-prod.cjs→名字保留 ✓
- lessons.md 已新增铁律 #93：「生产 seed 函数永远不能 update 已有数据，只能 insert」

### CourseSku 排序 + 移除多余横幅 ✅ 已完成 (2026-04-30)
- [x] 删除 sku-form-sheet 顶部蓝色"价格档位说明"横幅（顶部 label/汇总区已说明）
- [x] CourseSku 增加 `sort Int @default(0)` 字段，新建 migration `20260430130000_course_sku_sort`
- [x] zod schema/service 透传 sort，列表排序改为 `[sort asc, period asc]`（旧数据 sort=0 自动按 period 升序）
- [x] sku-form-sheet 顶行布局调整为 4 列：规格名称 / 排序 / 标准价 / 优惠价
- [x] 规格列表 Sheet 新增「排序」列展示
- [x] 生产端到端验证：3 个不同 sort 值的 SKU 按预期顺序返回；修改 sort 后顺序立即变化

### 课程规格双档学费/教材金额（按校区档位分摊）✅ 已完成 (2026-04-30)
- [x] Schema：CourseSkuPeriodTemplate 加 `tuitionB`/`textbookPriceB`（nullable，旧数据 fallback 标准档）
- [x] Migration `20260430120000_period_template_tier_b`
- [x] Zod schema + course-spu.service 透传新字段
- [x] order-price-builders 按 `student.campus.priceTier` 选学费/教材档位
- [x] sku-form-sheet UI：双档说明横幅 + 顶部价格 label 标注「标准档校区/优惠档校区实付」+ 期表格双档学费/双档教材金额 + 双档汇总对账（不一致软提示）+ 滚动模式新增期二次确认
- [x] /api/skus/missing-tier-b 检测接口 + courses-tab MissingTierBBanner 黄色横幅引导补填
- [x] 生产端到端验证：印象城（标准档）下单 tuitionOriginal=¥3698 / 斗门井岸（优惠档）下单 tuitionOriginal=¥2998 ✓

### 错误提示统一：useMutation 失败自动展示后端 message ✅ 已完成 (2026-04-30)
- [x] `src/hooks/use-fetch.ts` 的 `mutate`：失败时自动 `toast.error(json.error?.message ?? "操作失败")`，网络错误自动 toast "网络请求失败，请检查网络后重试"
- [x] 批量清理历史 fallback toast.error 写死文案 ~25 处（settings/students/marketing/orders/finance/classes/remedials/class-hours 全覆盖）
- [x] 部署生产 + Playwright 端到端验证：编辑学生改重名 → toast 显示「该校区已存在同名学生「XXX」（手机号 XXX），请核对后再操作」具体提示

### TODO：线上退款接入（后续迭代）
- 现状：审批通过后仅记账（Refund.status=0，Ledger 已写入 REFUND 条目扣减课时），未发起真实资金退款
- 待做：Refund.status 流转（0=仅记账 → 10=已打款）、对接微信/支付宝退款 API（使用原 payment.no）、退款成功回调更新 status/successTime、失败重试、与 Payment 已退金额联动
- 入口：`confirmRefund` 已支持手动标记，需在 UI 加操作 + 接入 SDK

---

## 订单取消现代化改造 — Phase 1（语义修复 + 审计 + 安全二次确认）⏳ 待执行

### 背景与目标
当前 `cancelOrder`（`src/services/order-query.service.ts:203`）存在三个问题：
1. **🔴 Payment.status=20 语义冲突**：schema 定义 `20=已退款`（schema.prisma:1050），但 cancelOrder 把待支付支付单也置为 20 并注释「已关闭」。导致退款统计/查询会把「取消未付」误算成「已退款」。
2. **🔴 零审计**：谁、何时、为何取消全部丢失，仅靠 `Order.updatedAt` 推断；客户投诉无法回查。
3. **🟠 浏览器原生 `confirm()`**：不符合 shadcn/ui 规范，不能填原因/不可移动端，与项目 Toast 已统一 `top-center` 的体验脱节。

Phase 1 范围：**仅修复上述三点**，不引入 Outbox/状态机重构/撤销窗口（那些放 Phase 2）。

### Payment.status=30「已关闭」三个触发场景
> 30 的核心定义：**支付单从未到账，且永不会再到账**（与 20=已退款"曾到账后退回"严格区分；财务报表退款总额 `SUM(price WHERE status=20)` 不能掺杂 30）。

| 场景 | 触发方 | Phase 1 | Phase 2 |
|---|---|---|---|
| **A. 订单被取消（未支付）** — 用户/销售点"取消订单"按钮，把关联的待支付 Payment 一并关停 | cancelOrder service | ✅ 本期实现 | — |
| **B. 支付二维码过期** — cron 扫描 `expireTime < now()` 的待支付 Payment 自动关闭 | cron worker | ❌ 不做 | ⏳ Phase 2 加 cron |
| **C. 用户切换支付方式** — 同一订单先生成微信支付单，后改用线下转账，旧支付单需关闭 | createWechatPayment/createAlipayPayment 入口 | ❌ 不做 | ⏳ Phase 2 |

**冻结字段（进入 30 后不可改）**：`price` / `payMethod` / `subChannel` / `proofImages` / `channelOrderNo` 全部保留作审计；`successTime` 永远 null。

**前端禁止行为**：30 状态的支付单不允许"重新发起支付"、不允许"上传新凭证"，列表 Badge 灰色显示「已关闭」。

### 影响面（必须事先理清）
- Payment.status 语义改动会触发对**全仓** `payment.status === 20` 的搜索与替换；目前已知用法（grep 自查）：
  - `cancelOrder` 写入 → 改为 `30`
  - `finance-payment.service.ts` 多处读取（确认/退款/审核流程）
  - 报表 / 财务 supervise tab / 列表 Badge 渲染
- 不动 `Order.status=30` 的语义（仍然是"已取消"），只在其上加审计字段。
- 不删除/重构 `OrderApproval` 模型，只在 cancel 时把待审批的 approval 也一并 close。

### 取消原因枚举（8 项，业界对齐 + 教育业定制）
| code | 中文 label | 写入方 | 备注最少字数 |
|---|---|---|---|
| `customer_request` | 客户主动放弃 | 销售/前台 | 2 字 |
| `course_mismatch` | 课程不合适（时间/类型/级别） | 销售/前台 | 2 字 |
| `price_objection` | 价格异议 | 销售/前台 | 2 字 |
| `duplicate` | 重复下单 | 销售/前台 | 2 字 |
| `payment_timeout` | 支付超时 | 系统自动（Phase 2 cron） | 自动文案 |
| `approval_rejected` | 审批未通过 | 系统自动（审批流回写） | 自动带审批意见 |
| `operational_void` | 运营作废（数据测试/价格录错/孤儿单等内部修正） | 校管/超管 | **≥10 字** |
| `other` | 其他 | 任意角色 | **≥10 字** |

### 1. Schema 改动（Senior DBA 视角）
- [ ] `Payment.status` 注释改为 `0=待支付 10=已支付 20=已退款 30=已关闭（订单取消/二维码过期/切换支付方式）`，**新增 30**，保留 20 原义不动
- [ ] `Order` 模型新增字段：
  - [ ] `cancelledAt DateTime?`（取消时间戳，独立于 updatedAt）
  - [ ] `cancelReasonCode String? @db.VarChar(50)`（枚举见上表 8 项）
  - [ ] `cancelReason String? @db.Text`（自由文本，必填）
  - [ ] `cancelledById String?` + `cancelledBy User? @relation("OrderCancelledBy")`（操作人）
  - [ ] User 反向关联 `ordersCancelled Order[] @relation("OrderCancelledBy")`
- [ ] 新增 `OrderStatusLog` 模型（审计表，未来 Phase 2 也能复用其它扭转 + 是业务数据回滚的"保险丝"）：
  ```prisma
  model OrderStatusLog {
    id         String   @id @default(cuid())
    orderId    String
    order      Order    @relation(fields: [orderId], references: [id])
    fromStatus Int
    toStatus   Int
    reasonCode String?  @db.VarChar(50)
    reason     String?  @db.Text
    operatorId String?
    operator   User?    @relation("OrderStatusLogOperator", fields: [operatorId], references: [id])
    metadata   Json?    // 释放的 couponIds/promotionCodeIds/depositIds/closedPaymentIds 快照（业务数据回滚靠它）
    createdAt  DateTime @default(now())
    @@index([orderId])
    @@index([createdAt])
    @@map("order_status_logs")
  }
  ```
- [ ] 索引：`Order` 加 `@@index([cancelledAt])` 便于"撤销窗口" Phase 2 cron 扫描
- [ ] **append-only 约束**：`OrderStatusLog` 不允许 UPDATE/DELETE（service 层只暴露 create + findMany；DBA 层后续可加 trigger 兜底）

### 2. Migration
- [ ] 新建 `prisma/migrations/20260505xxxxxx_order_cancel_audit/migration.sql`：
  - `ALTER TABLE orders ADD COLUMN cancelled_at TIMESTAMP, cancel_reason_code VARCHAR(50), cancel_reason TEXT, cancelled_by_id VARCHAR;` + FK + index
  - `CREATE TABLE order_status_logs ...` + 两个索引
  - **不**回填历史数据（已取消订单 cancelledAt=null 表示"历史无审计"）
- [ ] 本地 `npx prisma migrate dev` 验证表结构 + `prisma generate`

### 3. Service 层重构（Backend Architect 视角）
- [ ] 改造 `cancelOrder(id, input, ctx)`（`src/services/order-query.service.ts:203`）：
  - [ ] 入参从 `(id)` 改为 `(id, input: { reasonCode, reason }, ctx: { userId })`
  - [ ] 前置校验保留：`status===10` / `approvalStatus===1` 拒绝
  - [ ] 把待支付 payment 的 `status: 0 → 30`（不再写 20）
  - [ ] 同步把 `OrderApproval`（如果存在）置为"已关闭"或软删（具体行为取决于现有审批流，需要先读 OrderApproval 模型确认）
  - [ ] 事务内插入一条 `OrderStatusLog`：`fromStatus=order.status, toStatus=30, reasonCode, reason, operatorId, metadata={ releasedCouponIds, releasedPromotionCodeIds, releasedDepositIds, closedPaymentIds }`
  - [ ] 在 Order 上写 `cancelledAt=now()`, `cancelReasonCode`, `cancelReason`, `cancelledById`, `status=30`
  - [ ] **审计写入失败 = 整事务回滚**（保证审计完整性，不允许"取消成功但日志丢失"）
- [ ] 新增 `getOrderCancelLog(orderId)` 查询函数供详情页展示
- [ ] **不**动 deleteOrder（软删除独立维度）

### 4. Zod schema（Frontend Infrastructure 视角）
- [ ] `src/schemas/order.ts` 新增：
  ```ts
  export const cancelReasonCodeEnum = z.enum([
    "customer_request", "course_mismatch", "price_objection", "duplicate",
    "payment_timeout", "approval_rejected", "operational_void", "other",
  ]);
  export const cancelOrderSchema = z.object({
    reasonCode: cancelReasonCodeEnum,
    reason: z.string().max(500),
    confirmText: z.literal("CANCEL", { message: '请输入"CANCEL"以确认' }),
  }).superRefine((v, ctx) => {
    // operational_void 和 other 备注门槛 ≥10 字，其余 ≥2 字
    const min = (v.reasonCode === "operational_void" || v.reasonCode === "other") ? 10 : 2;
    if (v.reason.trim().length < min) {
      ctx.addIssue({ code: "custom", path: ["reason"],
        message: `请填写取消原因（≥${min} 字）` });
    }
  });
  ```
- [ ] 文案常量统一放 `src/lib/order-cancel-reasons.ts`（label 中文映射 + 备注门槛 + 写入方角色限制）
- [ ] 角色限制：`operational_void` 仅 `super_admin` / `campus_admin` 可选（前端 RadioGroup 按 ctx.role 过滤）；`payment_timeout` / `approval_rejected` 不出现在前端选项（系统自动写入）

### 5. API route 调整
- [ ] `src/app/api/orders/[id]/route.ts` 的 `_action === "cancel"` 分支：
  - [ ] 用 `cancelOrderSchema.safeParse(body)` 校验
  - [ ] 失败返回 `VALIDATION_ERROR` + 具体 message
  - [ ] 后端兜底校验：若 `reasonCode === "operational_void"` 但 `ctx.role` 不在 `[super_admin, campus_admin]` → 返回 403
  - [ ] 调用 `cancelOrder(id, parsed.data, { userId: ctx.userId })`

### 6. 前端 UI（shadcn AlertDialog 替代原生 confirm）
- [ ] 新建 `src/app/(dashboard)/orders/cancel-order-dialog.tsx`：
  - [ ] 受控 dialog，props: `order`, `open`, `onOpenChange`, `onSuccess`
  - [ ] 表单：`<RadioGroup>` 取消原因（按角色过滤后 5~6 选 1）+ `<Textarea>` 备注（动态 placeholder + minLength 提示）+ `<Input>` 输入 `CANCEL`
  - [ ] react-hook-form + zodResolver(cancelOrderSchema)
  - [ ] 提交按钮 `disabled` 直到 `confirmText==="CANCEL" && form.formState.isValid`
  - [ ] 调 `mutate("/api/orders/${id}", "PUT", { _action:"cancel", ...form.values })`，成功 toast.success
- [ ] 列表页 `src/app/(dashboard)/orders/page.tsx`：
  - [ ] 删除 `handleCancelOrder` 里的 `confirm(...)`
  - [ ] 改为弹 `<CancelOrderDialog>` 受控
- [ ] 详情页 `src/app/(dashboard)/orders/[id]/page.tsx`：
  - [ ] "取消订单"按钮（line 98 附近）也接入同一 Dialog 组件
  - [ ] **详情页底部新增「取消记录」区块**（仅当 `cancelledAt` 非空时渲染）：
    - 操作人姓名 + 角色
    - 取消时间（YYYY-MM-DD HH:mm:ss）
    - 原因码中文 label（带 Badge 颜色：客户类灰色 / 系统类蓝色 / 运营作废橙色）
    - 备注全文
    - 关联快照（释放的优惠券号 / 优惠码 / 关闭的支付单号）—— 折叠 `<Collapsible>` 默认收起

### 7. 一致性扫尾（举一反三铁律 #9）
- [ ] grep `payment.status === 20` / `status: 20` 全仓，确认改成 30 后没有把"已退款"误判成"已关闭"的地方
- [ ] grep `confirm(` 全仓，列出所有原生 confirm（remedials/schedules/students 等），**Phase 1 不动它们**，但记录到 lessons.md 作为后续清理 backlog
- [ ] 确认报表/财务侧 `payment.status === 20` 的统计逻辑维持原义（仅退款），不会被新加的 30 影响
- [ ] 前端 Payment STATUS_MAP 增加 `30 → { label: "已关闭", variant: "secondary" }` 兜底渲染

### 8. lessons.md 新增条目
- [ ] 「Payment.status 枚举值不可滥用：20=已退款（曾到账后退回）、30=已关闭（从未到账且永不会再到账），绝不能把'未支付的关停'写成 20」
- [ ] 「不可逆操作（取消订单、删除学生等）一律走 shadcn AlertDialog + 双重确认（输入特定文案），禁止原生 confirm()」
- [ ] 「业务状态扭转必须落 audit log（操作人/时间/原因/metadata 快照），仅靠 updatedAt 不够；审计表必须 append-only，写入失败必须整事务回滚」
- [ ] 「枚举字段加新值前必须检查所有读侧统计逻辑（payment.status=30 不能进退款金额统计），举一反三全仓 grep」

### 9. 验证（CLAUDE.md 铁律 #18 — Playwright 亲自跑通）
- [ ] 编译：`npx tsc --noEmit` 零错误
- [ ] 单元自查（手动）：本地起 dev → 创建订单 → 取消（不填备注 → 拦截 / 不输 CANCEL → 提交灰 / 选 operational_void 但备注 <10 字 → 拦截 / 完整填写 → 成功）
- [ ] 数据库查：取消后 `select * from order_status_logs where order_id=...` 应有一条；`payments.status` 应为 30 不是 20；`orders.cancelled_at/cancel_reason_code/cancel_reason/cancelled_by_id` 全部正确写入
- [ ] 副作用回归：被取消订单关联的优惠券/优惠码/定金状态正确还原（与改造前一致）
- [ ] 详情页：取消记录区块渲染正确，`<Collapsible>` 展开能看到 metadata 快照
- [ ] 部署：`./redeploy.sh`（含 tsc + ssh-deploy + 远程 migrate deploy + 幂等 seed）
- [ ] 生产 Playwright（`scripts/diagnose-order-cancel.mjs` 新建）：登录 → 创建订单 → 走完取消 Dialog → 验证 toast.success + 详情页"取消记录"展示正确 + DB 审计记录就位

### 10. 风险与回滚（三层）

#### 风险清单
- **风险 1**：Payment.status=30 在前端列表 Badge 没渲染 → **缓解**：前端 STATUS_MAP 加 30 兜底（见 §7）；测试覆盖
- **风险 2**：迁移期间老订单已经写了 status=20 表示"关闭"（旧版 cancelOrder 留下的脏数据）→ **核查**：`SELECT count(*) FROM payments WHERE status=20 AND id NOT IN (SELECT payment_id FROM refunds WHERE payment_id IS NOT NULL)` 检查脏数据；如有需补数据修正脚本（一次性 UPDATE 把这部分改为 30）
- **风险 3**：OrderApproval 关闭逻辑写错把待审批订单也清掉 → **缓解**：cancelOrder 已有 `approvalStatus===1` 拦截，先读懂 OrderApproval schema 再写
- **风险 4**：审计表写入失败但事务没回滚 → **缓解**：所有写操作放同一 `prisma.$transaction`，任何 step 报错全部回滚

#### 三层回滚预案

**A. 数据库 Schema 回滚**（最少触发 — 新字段都是 nullable + 新表独立，对老代码 backward compatible，基本不需要真回滚）
- 工具：手写补丁式 forward migration（Prisma 不自动生成 down）
  ```sql
  -- prisma/migrations/20260506_revert_order_cancel_audit/migration.sql
  ALTER TABLE orders DROP COLUMN cancelled_at, cancel_reason_code, cancel_reason, cancelled_by_id;
  DROP TABLE order_status_logs;
  ```
- **实际策略**：保留 schema，仅回退代码即可

**B. 应用代码回滚**（最常见）
- 触发：上线后 Dialog 卡死 / 审计写失败连带事务挂掉 / 30 状态前端渲染错乱
- 操作：`git revert <phase1-commit>` → `./redeploy.sh`
- 回退后：代码恢复老版（继续误用 status=20，但功能能跑）；新表保留无人写入零开销；期间已写入的 OrderStatusLog 数据不丢只是 UI 暂时不再展示

**C. 业务数据回滚**（最危险，OrderStatusLog 是救命稻草）
- 触发：新代码 bug 把不该取消的订单也取消了 / 副作用乱了
- 利用 `OrderStatusLog.fromStatus` + `metadata` 快照反向恢复：
  ```sql
  -- 1. 找出误取消窗口
  SELECT order_id, from_status, metadata
  FROM order_status_logs
  WHERE created_at BETWEEN '2026-XX-XX HH:MM' AND '...'
    AND to_status = 30;

  -- 2. 批量恢复 Order
  UPDATE orders SET status = osl.from_status,
    cancelled_at = NULL, cancel_reason_code = NULL,
    cancel_reason = NULL, cancelled_by_id = NULL
  FROM order_status_logs osl
  WHERE orders.id = osl.order_id AND osl.created_at BETWEEN ...;

  -- 3. 反向锁回优惠券（metadata.releasedCouponIds）
  UPDATE coupons SET status = 2, order_id = osl.order_id, deal_time = osl.created_at
  FROM order_status_logs osl
  WHERE coupons.id = ANY(SELECT jsonb_array_elements_text(osl.metadata->'releasedCouponIds'))
    AND osl.order_id IN (...);
  -- 优惠码/定金/支付单同理
  ```
- **没有 OrderStatusLog 完全无法恢复** —— 这是必须做这张表的根本原因

#### 5 项预防措施（预防 > 回滚）
1. **灰度策略**：先在测试校区"印象城"开启 → 跑 3 天 → 全量
2. **双写影子验证**：上线第一天，新 cancelOrder 跑完后再 dry-run 老逻辑对比结果（不实际写库），diff 写日志
3. **取消量监控**：每日取消数 > 历史均值 3σ → 日志告警（不接入 Sentry，靠人工/SQL 看）
4. **审计写失败 = 事务回滚**：见 §3，保证不会"取消成功但日志丢失"
5. **审计表 append-only**：service 层只暴露 create + findMany，禁止 UPDATE/DELETE（DB 层 trigger 后续加）

### 工时预估
- Schema + migration: 0.3h
- Service + API + Zod: 0.6h（含 superRefine + 角色兜底）
- 前端 Dialog + 列表/详情接入 + 取消记录区块: 1.0h
- 全仓 status=20 一致性扫尾: 0.3h
- 验证 + 部署 + Playwright 脚本: 0.5h
- **合计 ≈ 2.7h**

### 验收标准（Definition of Done）
1. 取消订单必须填原因码 + 备注（按 reasonCode 校验字数）+ 输 CANCEL
2. 取消后 `order_status_logs` 必有一条审计记录，详情页"取消记录"区块渲染完整（操作人/时间/原因 Badge/备注/metadata 快照）
3. `payments.status` 不再误用 20 表示"关闭"，新增 30 渲染正确
4. 现有 cancelOrder 副作用（优惠券/码/定金恢复）行为零回归
5. `operational_void` 仅校管/超管可选，备注 ≥10 字；前后端双重校验
6. 审计写失败 → 整事务回滚（手动注入异常验证）
7. tsc + 生产 Playwright 全部 ✅

### 工时预估
- Schema + migration: 0.3h
- Service + API + Zod: 0.5h
- 前端 Dialog + 列表/详情接入: 0.7h
- 全仓 status=20 一致性扫尾: 0.3h
- 验证 + 部署 + Playwright 脚本: 0.5h
- **合计 ≈ 2.3h**

### 验收标准（Definition of Done）
1. 取消订单必须填原因码 + 备注 + 输 CANCEL
2. 取消后 `order_status_logs` 必有一条审计记录，可在详情页查看
3. `payments.status` 不再误用 20 表示"关闭"
4. 现有 cancelOrder 副作用（优惠券/码/定金恢复）行为零回归
5. tsc + 生产 Playwright 全部 ✅

---

## 订单取消金额快照 + 定金归属提示（Phase 1.5）✅ 已完成 (2026-05-05)
- [x] cancelOrder service 新增 4 个金额聚合字段写入 `OrderStatusLog.metadata`：`releasedCouponAmount` / `releasedPromotionCodeAmount` / `releasedDepositAmount` / `closedPaymentAmount`（事后 SQL 直接查"取消单释放了多少钱"无需 join）
- [x] cancelOrder 返回值新增 `releasedAmounts` 摘要供前端展示
- [x] 详情页"取消记录"卡片：当 `releasedDepositAmount > 0` 时显示橙色警告框「⚠️ 释放了 ¥X 定金回到学生账户（仍留在系统作可用余额）。如需现金退款到银行卡，请到学生详情页「定金」tab 单独发起退款审批」
- [x] CancelOrderDialog 提交成功后：若释放定金 > 0，toast 显示金额 + description 提示用户走单独退款流程，duration=8000ms
- [x] CancelLogCard Collapsible 展开区在每个 ID 列表标题加金额（如「关闭的支付单（1 张，¥140）」）
- [x] OrderDetail 类型补 4 个 amount 字段
- [x] verify-order-cancel-audit.mjs 增强：断言 metadata 4 个 amount 字段都是 number；F 段验证 closedPaymentAmount === payment.price
- [x] 生产 E2E 验证：closedPaymentAmount=14000 与 payment.price 完全一致 ✅

## 取消+退款统一入口（Phase 2 — 待立项）⏳
**业界 Stripe / Shopify / 美团均采用 Unified Cancellation API**：用户视角永远只点一个"取消"按钮，后端自动分流：
- `order.status < 10` → 直接走当前 cancelOrder（已实现）
- `order.status >= 10` → 自动触发 Refund Saga：
  - 创建 Refund 记录（联动现有审批流）
  - 调微信支付 / 支付宝退款 SDK（使用原 payment.no）
  - 等待第三方回调 → status: 0 → 10（已打款）
  - 失败重试 + 告警
  - 与 `Payment.refunds` / `Refund.status` 联动

### 前置依赖（必须先做）
- 接入退款 SDK（`tasks/todo.md` 已有"TODO：线上退款接入"条目）：微信支付退款 API（V3）+ 支付宝退款 API + 退款回调通知 endpoint
- 退款失败重试机制（指数退避，3 次后人工介入）

### Phase 2 范围（依赖完成后）
- [ ] cancelOrder 入口对 `status >= 10` 不再抛错，改为自动调 startRefundSaga
- [ ] 详情页"取消订单"按钮文案根据 status 动态切换：「取消订单」/「取消并退款」
- [ ] CancelOrderDialog 在 status >= 10 时增加退款进度条 UI：「退款已发起 → 等待第三方回调 → 已到账」
- [ ] OrderStatusLog metadata 加 `refundId`、`refundAmount`、`refundChannel` 快照
- [ ] 与 Phase 1 metadata 金额快照打通：取消单完整资金链路一查到底
- [ ] 工时预估：3~5 天（含 SDK 接入 + 回调 + 退款审批 UI 优化 + E2E 验证）

### 风险
- 第三方退款 API 响应慢（异步），需要 polling/webhook 双保险
- 部分支付方式不支持原路退款（如线下凭证），需要 fallback 到人工财务退款
- 现有 Refund 模型 status=0 仅记账，未记真实打款流水 → 需要扩展字段

---

## 订单取消现代化改造 — Phase 2（B/C 触发场景 + 撤销窗口 + Outbox + 灰度）⏳ 待执行（一次做完）

### 用户决策（已锁定）
1. ✅ 24h 订单超时阈值，env var 可配（`ORDER_PAYMENT_TIMEOUT_HOURS=24`）
2. ✅ cron 框架用 **node-cron**（项目单实例够用，未来分布式再迁 BullMQ）
3. ✅ 撤销窗口 **15 分钟**
4. ✅ 撤销窗口内 Payment 不允许"继续支付"（status=30 立即生效）
5. ✅ Outbox handler 一期做：**微信通知 + Lead achievementStatus 重算**两个；告警走日志级（不接入 Sentry/Umami）
6. ✅ 一次做完（不分批）

### 总工时 ≈ 6 天，5 阶段执行

#### 阶段 0：基础设施（0.5d）
- [ ] feature flag 系统：`src/lib/feature-flags.ts`，`FF_ORDER_CANCEL_PHASE2` + `FF_ORDER_CANCEL_PHASE2_CAMPUSES` env var
- [ ] cron 框架：node-cron + Next.js 15 `instrumentation.ts` 注册启动
- [ ] cron 容器重启 catch-up 机制（避免漏跑）

#### 阶段 1：B/C 场景（1d）
**B 二维码过期 cron**：
- [ ] `src/lib/cron/expire-payments.ts` 每 10 分钟扫描 `expireTime < now() AND status=0` → status=30
- [ ] 同 cron 内：order 创建超 24h 仍未支付 → 调 `cancelOrder(orderId, { reasonCode: "payment_timeout" }, { operatorId: null })`
- [ ] env: `ORDER_PAYMENT_TIMEOUT_HOURS=24`

**C 切换支付方式**：
- [ ] `createWechatPayment` / `createAlipayPayment` 入口判断：existing.payMethod 不一致 → 调三方 closeOrder + DB status=30 + 创建新 Payment
- [ ] 幂等保护：existing 5 分钟内有 channelOrderNo → 拒绝（"检测到您可能已完成支付，请刷新"）
- [ ] CancelLogCard 兼容显示 cancelReasonCode=payment_timeout（系统码）+ operatorId=null（显示"系统"）

#### 阶段 2：Outbox 模式（1.5d）
- [ ] schema：`OutboxEvent` 模型（id/topic/payload/status/retryCount/lastError/nextRetryAt）+ 索引
- [ ] `cancelOrder` 事务内追加写入 outbox event：`topic="order.cancelled"`，payload 含完整快照
- [ ] `src/lib/cron/outbox-worker.ts` 每 5s 扫描，`FOR UPDATE SKIP LOCKED` 并发安全
- [ ] handler 注册表：`order.cancelled → [sendWechatNotification, recalcLeadAchievement]`
- [ ] sendWechatNotification handler：复用现有 `WechatNotification` 表，幂等（按 eventId 查重）
- [ ] recalcLeadAchievement handler：把订单关联的 Lead 的 achievementStatus 重算（学生没成单的 Lead 标记回"跟进中"）
- [ ] 指数退避重试：1+2+4+8+16=31 分钟，5 次失败 → status=dead_letter
- [ ] dead_letter 后台页（最简版本：只读 list，可后做）

#### 阶段 3：撤销窗口 15 分钟（2d）
**Schema 改动（4 张表加冻结字段）**：
- [ ] `Coupon.pendingReleaseAt DateTime?` + 索引
- [ ] `PromotionCode.pendingReleaseAt DateTime?` + 索引
- [ ] `Deposit.pendingReleaseAt DateTime?` + 索引
- [ ] `Payment.pendingReleaseAt DateTime?` + 索引（Payment 仍立即 status=30，但加标记用于撤销）

**Service 改动**：
- [ ] `cancelOrder` 改造：副作用从"立即真释放" → "标记 pendingReleaseAt + 维持原 status"（Payment 例外，仍立即 status=30）
- [ ] 新增 `undoCancelOrder(id, ctx)`：超时 15min 拒绝；清除 pendingReleaseAt；恢复 Order 状态；写新审计记录 reasonCode="undo"
- [ ] 列表/详情 API 过滤：所有"我的优惠券/可用定金"等接口必须排除 `pendingReleaseAt IS NOT NULL` 的记录
- [ ] `src/lib/cron/release-pending.ts` 每分钟扫描：`pendingReleaseAt + 15min < now()` → 真正释放副作用
- [ ] startup 检查：server 启动时立即跑一次（catch up 容器重启期间漏掉的）

**前端改动**：
- [ ] CancelOrderDialog onSuccess：toast 加 `action: { label: "撤销", onClick: undoCancel }`，duration=15000ms
- [ ] CancelLogCard：当 `cancelledAt + 15min > now()` 显示「⏱ 还可在 X 分钟内撤销取消」按钮 + 倒计时
- [ ] 详情页：撤销成功后 toast "已恢复订单"

**API 路由**：
- [ ] `POST /api/orders/[id]/undo-cancel`：调 undoCancelOrder + 权限检查（仅原 cancelledById 或 super_admin/campus_admin 可撤销）

#### 阶段 4：灰度 + 双写影子 + 监控（1d）
**灰度发布流程文档**：
- [ ] 编写 `docs/phase2-rollout.md`：Day0 全 false → Day1 印象城单点 → Day4 全开
- [ ] CI 强制：上线时 `FF_ORDER_CANCEL_PHASE2=false` 默认值

**双写影子（仅撤销窗口阶段，临时启用）**：
- [ ] schema：`ShadowCompareLog` 模型
- [ ] `simulateOldCancelOrder(order)` dry-run 函数（不写库，模拟老逻辑结果）
- [ ] cancelOrder 内：`if (FF_SHADOW_COMPARE)` 写 ShadowCompareLog
- [ ] 每天 cron 扫描 matched=false → 邮件告警

**监控**：
- [ ] schema：`MetricsDaily` 模型（metric/date/value/campusId/metadata）
- [ ] cron 每天凌晨 1:00 写入昨日各校区取消量
- [ ] 异常检测：今日 > 30 天均值 + 3σ → 写 audit 表（告警停留日志级，不接入 Sentry）

### 验证矩阵（E2E 全覆盖）
- [ ] B：手动改 expireTime 为过去 → cron 跑 → payment.status=30 ✓
- [ ] B：建订单 + 25h 不付 → 自动取消 + cancelReasonCode=payment_timeout ✓
- [ ] C：先微信再支付宝 → 旧 Payment status=30 + 新 Payment 创建 ✓
- [ ] Outbox：取消订单 → outbox_events 写入 → 5s 后变 delivered ✓
- [ ] Outbox：handler 抛错 → retryCount++ + nextRetryAt 正确 ✓
- [ ] Outbox：5 次失败 → dead_letter ✓
- [ ] Undo：取消 → 5 分钟内撤销 → 订单恢复 + 优惠券仍锁定 ✓
- [ ] Undo：取消 → 16 分钟后撤销 → 报错 + 优惠券已释放 ✓
- [ ] Undo：撤销期间 cron 跑过 → 不释放（pendingReleaseAt 未到期）✓
- [ ] Feature flag：FF=false 全部走老路径 ✓
- [ ] Feature flag：CAMPUSES=印象城 → 印象城走新，斗门走老 ✓

### 风险与回滚
- **风险**：cron 漏跑（容器重启期间）→ startup catch-up 兜底
- **风险**：撤销窗口期 Payment 状态混乱 → 立即 status=30 简化状态机
- **风险**：handler 死循环 → try-catch 包到 handler 级别
- **回滚**：feature flag 一键关闭即可回到 Phase 1 行为

---

## 取消订单与"准已支付"中间态改造 — Phase 3（C 方案 v3）⏳ 待用户最终确认

### 业务背景（用户 2026-05-06 确认）
- 三种支付方式（第三方/微信/支付宝）**都有 T+1 结算延迟**：客户端支付成功后，钱实际 T+1 才到公司银行账户
- 现状不一致：offline 走"两步制"（凭证→财务审核），微信/支付宝走"一步制"（回调=已支付，无对账）
- 财务无法在系统里看到"哪些微信/支付宝订单待结算到银行账户"，对账依赖手工
- "订单创建即生成课时" 的现有行为不能改（家长付款后即可安排上课）

### 核心目标
1. 引入 `Order.status=5` "已支付待对账" 中间态（三种支付方式统一）
2. 三种支付方式回调成功后**统一推到 status=5**（不再直接到 10）
3. `status=5` 严禁直接 cancelOrder（必须走凭证作废 / 退款流程）
4. 修复"已取消订单被晚到回调复活"的并发漏洞
5. 取消时未消耗课时回收 + 已消耗时禁止取消（强制走退款）

### 状态机最终方案

| Order.status | 名称 | 触发 | Payment.status | reviewStatus | 客户/财务视角 |
|---|---|---|---|---|---|
| `0` | 待支付 | 订单创建 | - / 0 | 0 / 3 | 未付款 / 凭证被拒 |
| `5` | **已支付待对账** | offline 提交凭证 / 微信回调 / 支付宝回调 | 0(offline) / 10(微信支付宝) | **1** | 客户已付，财务待对账 |
| `10` | 已对账 | 财务审核通过 | 10 | 2 | 资金已落账 |
| `30` | 已取消 | cancelOrder | 30 | - | - |

### 阶段 3.1 ── Schema + 数据迁移（半天）

#### 3.1.1 Prisma schema 变更（不要 db push，必须 migrate dev）
- `Order.status` 注释更新："0=待支付 5=已支付待对账 10=已对账 20=已完成 30=已取消"
- `Payment` 模型不动（status/reviewStatus 字段语义扩展，不改字段）

#### 3.1.2 迁移脚本（migrations/<ts>_add_order_status_5/migration.sql）
```sql
-- 历史数据：offline 已提交凭证未审核的订单 → status 0→5
UPDATE orders SET status = 5
WHERE status = 0
  AND id IN (
    SELECT order_id FROM payments
    WHERE pay_method = 'offline' AND status = 0 AND review_status = 1
      AND order_id IS NOT NULL
  );
-- 微信/支付宝历史订单：已经在 status=10 的不动（旧数据当作"已对账"）
-- 不回溯改造历史数据，避免影响财务月报历史口径
```

#### 3.1.3 影响范围统计（先 dry-run）
- [ ] 跑统计：当前 `status=0 + Payment.reviewStatus=1` 的订单数量（影响行数）
- [ ] 影响行数 < 100：直接迁移；> 100：分批 + 日志监控

### 阶段 3.2 ── 核心服务层改造（1.5 天）

#### 3.2.1 `finance-payment.service.ts`
- [ ] `createOfflinePayment` 提交凭证后追加 `tx.order.update(status: 5)`
- [ ] `handleWechatNotify` 回调成功：
  - Payment.status: 0→10（不变）
  - Payment.**reviewStatus: 0→1**（新增）
  - Order.status: 0→**5**（不再到 10）
  - 课时生成调用：保留（generateClassHoursForOrder 幂等）
- [ ] `handleAlipayNotify` 同 wechat 改造
- [ ] `simulatePaymentSuccess`（开发用）同步改造
- [ ] `reviewOfflinePayment(approve)`：
  - Order.status: 5→10
  - Payment.reviewStatus: 1→2（不变）
  - 写 OrderStatusLog `reasonCode="reconcile_approve"`
- [ ] `reviewOfflinePayment(reject)`：
  - 仅当 `payMethod="offline"` 才能 reject 回退订单
  - Order.status: 5→0
  - Payment.status: 0→30 + 解绑 orderId（保留审计）
  - Payment.reviewStatus: 1→3
  - 写 OrderStatusLog `reasonCode="voucher_voided"`
- [ ] **新增** `markReconcileAnomaly(paymentId)`（仅微信/支付宝路径）：
  - Order.status 维持 5
  - Payment.reviewStatus: 1→3
  - 写 OrderStatusLog `reasonCode="reconcile_anomaly"`
  - 写 Outbox `payment.reconcile_anomaly`（财务工单 + 微信通知运营）

#### 3.2.2 `order-query.service.ts` cancelOrder 重构
```ts
// 前置守卫
if (order.status === 30) throw "订单已取消，请勿重复操作";
if (order.status === 10) throw "订单已对账，请走退款流程";
if (order.status === 5) {
  const payMethod = payment?.payMethod;
  if (payMethod === "offline") {
    throw "订单凭证待审核，请先在财务页将凭证作废后再取消";
  } else {
    throw "订单已收款（微信/支付宝），请走退款流程";
  }
}
if (order.approvalStatus === 1) throw "订单待审批中";

// status=0 取消：新增课时检查
const classHours = await tx.classHour.findMany({ where: { orderId: id } });
const hasConsumed = classHours.some(ch => ch.periodRemains < ch.period);
if (hasConsumed) throw "该订单已开始上课，请走退款流程";

// 回收课时（含 Ledger）
await tx.classHourLedger.deleteMany({ where: { classHourId: { in: chIds } } });
await tx.classHour.deleteMany({ where: { orderId: id, periodRemains: { equals: prisma.classHour.fields.period } } });

// 关闭三方支付通道（best-effort）
const wxPayments = paymentsToClose.filter(p => p.payMethod === "wechat");
for (const p of wxPayments) try { await closeWechatOrder(p.no); } catch (e) { console.warn(...); }
const aliPayments = paymentsToClose.filter(p => p.payMethod === "alipay");
for (const p of aliPayments) try { await closeAlipayOrder(p.no); } catch (e) { console.warn(...); }
```

#### 3.2.3 回调防御（修复"已取消订单复活"竞态）
- [ ] `handleWechatNotify` 在 update 前先查 Order.status：
  ```ts
  if (payment.orderId) {
    const order = await tx.order.findUnique({ where: { id: payment.orderId } });
    if (order?.status === 30) {
      // 取消后晚到的回调
      await tx.payment.update({ where: { id: payment.id }, data: { status: 20 } });
      await tx.orderStatusLog.create({
        data: {
          orderId: payment.orderId,
          fromStatus: 30,
          toStatus: 30,
          reasonCode: "delayed_callback_after_cancel",
          metadata: { paymentId: payment.id, channelOrderNo: transaction_id },
        },
      });
      await tx.outboxEvent.create({
        data: { topic: "payment.callback_after_cancel", payload: {...} },
      });
      return; // 不复活订单
    }
  }
  // 正常路径：Order.status 推到 5（不再是 10）
  await tx.order.update({ where: { id: payment.orderId }, data: { status: 5 } });
  ```
- [ ] `handleAlipayNotify` 同步改造
- [ ] `simulatePaymentSuccess` 同步改造

#### 3.2.4 supportLib `lib/alipay.ts` 新增 `closeOrder`
- [ ] 调支付宝 `alipay.trade.close` API
- [ ] 失败仅 warn 不阻塞（与微信对齐）

#### 3.2.5 cron `expire-payments.ts` 适配
- [ ] 任务 1（过期支付单）保留 reviewStatus !== 1 的过滤（避免误关待对账微信单）
- [ ] 任务 2（24h 整单取消）新增过滤：`status: 0`（不动 5/10）+ 加上 ClassHour 未消耗校验
- [ ] 自动取消时若 ClassHour 已被消耗 → 跳过 + warn"建议人工走退款"

### 阶段 3.3 ── UI 改造（1 天）

#### 3.3.1 订单列表 `orders/page.tsx`
- [ ] STATUS_MAP 增加 `5: { label: "已支付待对账", variant: "secondary" }`（黄/蓝色标识）
- [ ] 状态筛选器增加 `<SelectItem value="5">已支付待对账</SelectItem>`
- [ ] 副 Badge 逻辑：
  - `payment?.reviewStatus === 1` → "待对账"（替换原"凭证待审核"，更通用）
  - `payment?.reviewStatus === 3 && payMethod === "offline"` → "凭证被拒"
  - `payment?.reviewStatus === 3 && payMethod !== "offline"` → "对账异常"

#### 3.3.2 订单详情 `orders/[id]/page.tsx`
- [ ] STATUS_MAP 同步
- [ ] 顶部说明卡：`status=5` 时显示"客户已支付，等待财务核对到账（T+1 结算）"
- [ ] 取消按钮逻辑：
  - `status=0` 且无消耗课时：可点 + 弹原对话框
  - `status=5`：disable + tooltip "凭证待对账，无法直接取消"，旁边显示"前往财务对账"链接

#### 3.3.3 取消订单弹窗 `cancel-order-dialog.tsx`
- [ ] description 加红色提示框，提交前后端会做：
  - "释放优惠券/优惠码/定金"（不变）
  - "回收未消耗课时"（新增）
  - "关闭微信/支付宝支付通道"（新增）

#### 3.3.4 财务页 `finance/page.tsx` 待审核 Tab
- [ ] 列表 where 条件：`reviewStatus === 1`（不再限定 payMethod=offline）
- [ ] 列新增：支付方式（offline/wechat/alipay）+ 渠道流水号（channelOrderNo）
- [ ] offline 行：保留"通过 / 拒绝"按钮
- [ ] 微信/支付宝行：
  - "通过"按钮 → 调 reviewOfflinePayment(approve)（复用，因为后端逻辑一致）
  - "标记异常"按钮 → 调新增的 markReconcileAnomaly API
  - 点击"渠道流水号"复制到剪贴板（财务在微信/支付宝商户后台核对用）

#### 3.3.5 财务月报口径调整 `finance-payment.service.ts queryPayments`
- [ ] 营收（已落账）：`Order.status=10`
- [ ] 在途资金：`Order.status=5`（新增看板，按 payMethod 分组显示金额）
- [ ] 不影响 status=30 不进统计的现有规则

### 阶段 3.4 ── 灰度 + 监控（半天）

#### 3.4.1 复用 `isPhase2EnabledForCampus` 灰度开关
- [ ] 默认 false（关闭新行为）→ 微信/支付宝回调维持老路径（直接到 status=10）
- [ ] 白名单一个校区先开 7 天观察
- [ ] 注意：feature flag 关闭时，offline 路径也维持旧行为（status=0 + reviewStatus=1）以确保完整回滚

#### 3.4.2 监控指标
- [x] ~~Sentry tag `order_status_5_count`~~（已取消：2026-06-14 决定不接入；order.status=5 停留时间靠人工/SQL 看）
- [ ] Outbox `payment.callback_after_cancel` 监控告警（异常事件）
- [ ] 财务对账 SLA：status=5 停留 > 72 小时 → 自动 Outbox 通知运维

### 阶段 3.5 ── 测试矩阵（半天）

#### 3.5.1 单元测试 (Vitest)
- [ ] `cancelOrder` 各种 status 入口（0/5/10/30）
- [ ] `cancelOrder status=0` + ClassHour 已消耗 → 抛错
- [ ] `cancelOrder status=0` + ClassHour 未消耗 → 回收成功
- [ ] `handleWechatNotify` Order.status=30 → 不复活 + Payment.status=20
- [ ] `markReconcileAnomaly` 仅 wechat/alipay 可用，offline 报错
- [ ] `reviewOfflinePayment(reject)` 仅 offline 可用，wechat/alipay 报错

#### 3.5.2 E2E 测试 (Playwright，开发环境，dev tunnel)
- [ ] 场景 A：offline 凭证提交 → status=5 → 财务通过 → status=10
- [ ] 场景 B：微信扫码模拟支付 → status=5 → 财务对账通过 → status=10
- [ ] 场景 C：状态 5 时点取消 → 按钮 disabled + tooltip
- [ ] 场景 D：建订单未支付 → 取消 → 课时被回收
- [ ] 场景 E：建订单已扣 1 课时 → 取消 → 报错"已开始上课"
- [ ] 场景 F（高优先级）：模拟取消 + 微信回调晚到 → Payment.status=20 + 订单仍 30

#### 3.5.3 生产 Playwright 验证（注意 lessons #88：不能走破坏性 UI）
- [ ] 仅查询新 status=5 在生产数据中的存在情况（GET-only）
- [ ] 创建测试订单（前缀 `__E2E_`）走完 5→10 全流程后软删（含 lessons #101 清理验证）

### 阶段 3.6 ── 文档 + lessons.md 沉淀（0.5 天）

- [ ] `docs/deploy-guide.md` 新增"取消订单与对账流程 SOP（v2.0）"章节
- [ ] `tasks/lessons.md` 追加新条目：
  - "微信/支付宝也走两步制（回调=已扣款，财务对账=已落账）"
  - "取消订单需检查课时消耗，未消耗回收，已消耗禁止"
  - "回调防御：handleXxxNotify 必须先查 Order.status 防复活"
- [ ] `MEMORY.md` 索引更新

---

### 总工时预估
| 阶段 | 工时 | 风险 |
|---|---|---|
| 3.1 Schema + 迁移 | 0.5 天 | 低（迁移幂等） |
| 3.2 服务层 | 1.5 天 | 中（涉及核心状态机） |
| 3.3 UI 改造 | 1 天 | 低 |
| 3.4 灰度 + 监控 | 0.5 天 | 低（复用现有 flag） |
| 3.5 测试矩阵 | 0.5 天 | 低 |
| 3.6 文档 + lessons | 0.5 天 | 低 |
| **总计** | **4.5 天** | - |

### 验收标准（Definition of Done）
1. ✅ Schema migration 应用成功 + 迁移脚本幂等可重跑
2. ✅ 三种支付路径走完都进入 status=5（除非 feature flag 关闭）
3. ✅ status=5 时取消按钮 disabled + 后端 API 守卫
4. ✅ status=0 取消时课时正确回收（未消耗）/ 报错（已消耗）
5. ✅ 微信/支付宝晚到回调不能复活已取消订单
6. ✅ 财务对账页统一显示三种支付方式的 reviewStatus=1
7. ✅ 所有单元测试 + E2E 测试通过
8. ✅ 生产部署 + Playwright 验证（≥1 个真实订单走完 5→10 全流程）
9. ✅ lessons.md 记录新经验

### 回滚预案
- **L1**：feature flag `PHASE2_ENABLED_CAMPUSES=` 清空 → 新代码全部回到老路径
- **L2**：迁移脚本回滚 SQL（`UPDATE orders SET status = 0 WHERE status = 5`）
- **L3**：deploy.sh prod ssh-deploy 部署上一个 git tag

### 风险点与缓解
| 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|
| 历史数据迁移错位 | 低 | 高 | 先 dry-run + 影响行数统计 |
| 微信回调晚到导致 status=10→5 倒退 | 低 | 中 | 回调里加 status>=5 跳过守卫 |
| 财务页性能下降（Tab 范围扩大） | 低 | 低 | 加 reviewStatus 索引 |
| 课时回收破坏 Ledger 历史 | 中 | 高 | 仅 periodRemains==period 才删，加 audit log |
| feature flag 关闭时状态混乱 | 低 | 中 | E2E 验证两种 flag 状态都能跑通 |
| 财务对账人工跟不上 → status=5 堆积 | 中 | 中 | 监控告警 + 按月对账 SOP

---

## 整单退费（多期 seasonal SKU 一键退）— Phase 4 ⏳ 待用户最终确认

### 业务背景（用户 2026-05-07 确认）
- 旧课程体系（30 课时分季节多期）一次报名生成多个 OrderItemPeriod，每期独立显示"退费"按钮
- 单期退费在多期场景下要点 N 次按钮，财务效率低 + 容易漏期
- 真实退款金额是销售/家长**谈判结果**，不是系统理论值（教培行业常态）
- 系统应：① 提供理论计算作"谈判依据" ② 允许编辑实际金额 ③ 留下差额审计

### 触发条件
- `order.status === 10`（已对账，能退款的状态）
- `order.items.some(i => i.periods.length >= 2)`（多期；rolling/单期不显示）
- `!hasPendingOrderRefund`（不存在进行中或已通过的整单退）

### 核心算法
- **未消耗**：理论退款 = Σ各期(tuitionRemains + textbookPaid where !textbookRevenueRecognized) ≈ payPrice
- **部分消耗**：每期理论退 = ClassHour.tuitionRemains + (未确认收入教材)
- **实际退款** = 销售/财务输入（默认 = 理论值，可改）
- 差额规则：
  - actual === theoretical → reason 选填
  - actual < theoretical → reason ≥10 字必填
  - actual > theoretical → 危险确认输 `OVER` + 仅 super_admin/campus_admin 可提交

### 阶段 4.1 ── 后端 service + API（1 天）

#### 4.1.1 finance-refund.service.ts 新增
- `previewOrderRefund(orderId)` → 返回每期 theoretical + 总额
- `createOrderRefundRequest({orderId, actualAmount, differenceReason, comment}, ctx)`
  - 重算 theoretical 防客户端篡改
  - actual > theoretical → 仅 super_admin/campus_admin 否则 throw FORBIDDEN
  - 校验 order.status === 10 + items.some(periods.length >= 2)
  - 校验不存在 plan.mode="order" 的 pending refund
  - 创建 1 张 Refund (refundType=1, plan.mode="order", plan 完整存 perPeriod/theoretical/actual/diff/reason)

#### 4.1.2 approveClassHourRefund 加 mode="order" 分支
- 各期 ClassHour.periodRemains/tuitionRemains 全清零
- 各期 OrderItemPeriod.textbookRevenueRecognized = true（防重退）
- 写 ClassHourLedger
- Order.status 维持 10
- 写 OrderStatusLog `reasonCode="order_full_refund"` + metadata

#### 4.1.3 新 API route
- `GET /api/refunds/order/preview?orderId=xxx`
- `POST /api/refunds/order`
- 行级权限：canAccessCampus(order.campusId)

#### 4.1.4 Schema
- src/schemas/finance.ts 加 createOrderRefundSchema

### 阶段 4.2 ── 前端 OrderRefundDialog（0.5 天）

#### 4.2.1 新组件 `orders/[id]/order-refund-dialog.tsx`
- 表格：期号 / 季节-学年 / 已消耗/总 / 剩余 / 退学费 / 教材
- 实际金额输入 + 「使用理论值」按钮
- 差额说明 Textarea（条件必填）
- actual > theoretical 时显示危险 banner + OVER 确认 Input
- 提交校验 + Toast 反馈

#### 4.2.2 详情页按钮入口
- "订单项目"卡片上方加按钮
- 显示条件：order.status===10 + items.some(periods.length>=2) + !hasPendingOrderRefund

#### 4.2.3 期级按钮联动
- hasPendingOrderRefund=true → 期级"退费"按钮隐藏
- order-items-card 接 prop hasPendingOrderRefund

### 阶段 4.3 ── 财务退款审批 tab（0.5 天）
- 列表行 Badge：「整单退费」/「按期退费」
- 详情弹窗 mode="order" 时显示 perPeriod + theoretical/actual/diff

### 阶段 4.4 ── 测试 + 部署（0.5 天）

dev Playwright 8 场景：
- rolling SKU / seasonal 单期 → 按钮不显示
- seasonal 多期 → 按钮显示
- 情况 A 未消耗 → theoretical = payPrice → 审批通过 → 课时清零
- 情况 B 消耗后 → theoretical 排除已确认教材 → 审批通过
- 谈判差额 actual < theoretical → reason 校验
- 越权多退 actual > theoretical：sales 403 / super_admin OVER 通过
- 期级按钮联动：pending 时隐藏 / 拒绝后恢复
- OrderStatusLog + Refund.plan 完整性

prod ssh-deploy + 只读验证 + docs/order-operations-guide.md 加"整单退费 SOP"小节

### 总工时：2.5 天

### Schema 不动 ✅
所有信息存进现有 Refund.plan JSON。无 migration。

### 风险点
| 风险 | 概率 | 影响 | 缓解 |
|---|---|---|---|
| theoretical 与期级退费口径不一致 | 中 | 中 | 复用 ClassHour.tuitionRemains（已按比例预算）|
| 教材误重退 | 低 | 中 | textbookRevenueRecognized=true 锁定 |
| 期级 + 整单并发 | 低 | 中 | createOrderRefundRequest 校验互斥 |
| 谈判差额滥用 | 中 | 高 | actual > theoretical 强制 super_admin + OVER |
| seasonal 单期误触发 | 低 | 低 | periods.length >= 2 严格判断 |

---

## 2026-05-11 三路径支付 0→5 统一修复

- [x] 排查 wechat/alipay 支付成功后 Order.status 卡在 0 的根因（多余的 approvalStatus 守卫）
- [x] handleWechatNotify / handleAlipayNotify / simulatePaymentSuccess 三处去掉 0→5 的 approvalStatus 守卫（保留 status===0）
- [x] rejectOrder 改造：Payment.status=10（已扣款）时不删，标 reviewStatus=3 + OrderStatusLog + Outbox
- [x] tsc --noEmit 通过
- [x] ./deploy.sh prod ssh-deploy 完成（容器 Healthy）
- [x] Playwright 生产验证：scripts/verify-no-approval-gate-on-pay.mjs 全部通过（修复证据 + 三标签共存 + 审批通过后 5→10）
- [x] lessons.md 沉淀（#124 三路径统一守卫 / #125 process.env.USER 陷阱）
- [ ] 存量卡住订单 020260511933648（微信）/ 020260511824660（支付宝）：等审批人在小程序通过审批后由 approveOrder 兜底自动 0→5（无需 DB 干预）
- [ ] 后续清理生产测试单 NOGATE_mp1pyvrl


## 2026-05-11 审批拒绝 闭环补全（用户追加需求）

- [x] outbox-handlers.ts 补 `approval.rejected_after_paid` 路由 + alert handler（财务可在 docker logs 看到告警）
- [x] finance-payment.service.ts 抽 `assertOrderPayable` 守卫，接入 createPaymentForOrder / createOfflinePayment / createWechatPayment / createAlipayPayment / simulatePaymentSuccess 五处入口
- [x] 订单详情页 status=0+approvalStatus=3 时隐藏「去支付」，主按钮变「编辑重提交」
- [x] tsc + prod deploy + Playwright 5/5 通过（含拦截 1/2）
- [x] lessons.md #126 沉淀
- [ ] （已确认放弃）分支 B（已付款被拒）不增加 resubmit 入口，必须走退款流程
- [ ] 后续清理生产测试单 NOGATE_mp1qt25k



## 2026-05-13 对账异常三出口闭环（lessons #134）

- [x] A2 reapproveReconcileAnomaly：Payment.reviewStatus 3→2 + Order 5→10（复用 reviewOfflinePayment approve 后半段：generateClassHoursForOrder + activatePendingTransfers）
- [x] A3 createReconcileMismatchRefund + approveReconcileMismatchRefund：金额不符 → 建 Refund(refundType=6, plan.mode=reconcile_mismatch) 进财务退款审批；审批通过后 Payment 10→20 + Order 5→30 + 副作用回滚
- [x] A4 closeReconcileLost：内联副作用回滚 + Payment 10→30 + Order 5→30（不建 Refund，钱没收到）
- [x] B1 API 路由：reconcile/reapprove + reconcile/mismatch-refund + reconcile/close-lost
- [x] B2 refundType=6 全仓 6 处同步：schema 注释 / queryClassHourRefunds in [...] / api/refunds/[id]?action=approve dispatch / finance.service barrel / finance-refund-tab Badge + 弹窗明细分支
- [x] C1 payment-review-dialog 三按钮处理面板：[重新对账通过] [金额不符退款（实付金额输入）] [确认丢账并关闭] + 二级确认面板
- [x] C2 订单详情红 banner 三出口说明 + 顶部「前往对账异常处理」按钮
- [x] 评估 Payment.orderId @unique 升级：发现 1:N 会连锁影响 50+ 处 UI，改为「金额不符一律退给客户让销售决定重新下单」
- [x] dev 3 个 Playwright 验证脚本全部通过：reapprove / mismatch-refund + approve / close-lost
- [x] prod 部署 + 真实存量订单 O020260513253283 跑 reapprove 5→10 通过
- [x] lessons.md #134 沉淀 + MEMORY.md 进度同步



## 2026-05-14 双课程体系班级与排课适配 ✅ 全量完成

**背景**：班级建立目前只选 Course，旧课程体系（30 课时×4 季×N 学年）无法表达"2026 春班 vs 2026 暑班"；订单选班对旧体系订单期需要精确匹配「同 Course + 同 season + 同 seasonYear」。Schema 层 `Class.season/seasonYear` + `CourseSku.seasonality` + `CourseSkuPeriodTemplate.allowedSeasons` + `OrderItemPeriod.season/seasonYear` 全部已落库，本次仅做 UI/校验层闭环。

**用户决策（2026-05-14 确认）**：
- 体系判定：看 Course.skus 的 seasonality（任一 seasonal → 旧体系）
- 班级起点：课程下拉笛卡尔积展开（旧体系 4 季×3 学年 = 12 项；上一/当前/下一学年）
- 班级×季节粒度：1 班 = 1 期
- 存量：暂不动，UI 对 null season 班级显示「未标季」徽标

**任务清单（10 项，全部完成 2026-05-14）**：
- [x] 1. `src/schemas/class.ts` createClassSchema 加 season + seasonYear 字段
- [x] 2. 新建 `src/lib/course-mode.ts`：getCourseDeliveryMode + formatSeasonBadge + getSeasonYearCandidates
- [x] 3. CourseOption 类型扩 `skus: { seasonality }[]`
- [x] 4. `class-dialog.tsx` 课程下拉笛卡尔积重做（rolling=1 项 / seasonal=4 季×3 学年=12 项）；use-class-crud + page.tsx 透传 props
- [x] 5. `class.service.ts` createClass + updateClass：seasonal 必填 season+year，rolling 强制 null
- [x] 6. `class-table.tsx` 课程列追加季节徽标（含 null=「未标季」灰底）；OrderDetail.periods.season/seasonYear 放宽 null
- [x] 7. `period-class-picker-dialog.tsx` 标题+文案 null 兜底；order-items-card 期渲染 null 兜底 + rolling 期转期按钮禁用
- [x] 8. dev 验证 `scripts/verify-class-season-dev.mjs` 7/7 全绿
- [x] 9. tsc 0 错 + ssh-deploy prod + `scripts/verify-class-season-prod.mjs` 9 项断言全绿 + 测试数据已清理
- [x] 10. lessons + MEMORY 同步



## 2026-05-15 作业图片批注（教师端批改 · 双端可批注）

**背景**：教师批改作业（主要在小程序）时，希望能在学生提交的图片上叠加 ✓勾、✗叉、○圈、手绘笔触作为批注与简单评语（手绘中英文）。现有 `HomeworkAttachment.annotations` 字段 + `/api/homework-attachments/[id]/annotate` PC 接口 + `saveAnnotation` service 早就存在（schema 注释 "Phase 2"），但小程序权限不通、UI 完全没接通——又一例 lessons #141「schema 已铺好但 UI 没接通的半成品」。

**用户决策（2026-05-15 确认）**：
- 存储方案：**C 双轨**——矢量 JSON（教师可二次编辑）+ 合成 PNG（家长直接看）
- 入口范围：**双端都可批注**（小程序教师端 + PC 教师端）
- 标注工具集：**基础版**——✓勾 / ✗叉 / ○圈 / 手绘笔（单色红、固定笔粗）/ 撤销 / 清空。手绘可写中英文。

**关键风险/取舍**：
1. Taro Canvas 同层渲染密集笔触（>500 points）需要 throttle(16ms)
2. iOS EXIF orientation 在 PC 端用 `createImageBitmap({imageOrientation: "from-image"})` 兜底
3. 合成图二次编辑会孤儿化旧合成图，首期不做 GC（3 个月后看 R2/Kodo 占用决定）
4. 双端互通：同一份 shapes JSON + 同一张合成 PNG，小程序画的标注 PC 能继续编辑（反之亦然）

**数据结构（前后端共享）**：
```ts
type AnnotationData = {
  version: 1; imageWidth: number; imageHeight: number;
  shapes: Shape[];
};
type Shape =
  | { id; type: "stroke"; color; width; points: [number, number][] }  // 归一化 0-1
  | { id; type: "tick" | "cross"; x; y; size; color }
  | { id; type: "circle"; x; y; rx; ry; color };
```

**任务清单（16 项）**：

### 阶段 1：数据 + 后端
- [ ] 1.1 schema.prisma `HomeworkAttachment` 加 `annotatedFileKey String? @db.VarChar(500)` + `annotatedFileUrl String? @db.VarChar(1000)`
- [ ] 1.2 migration `20260515HHMMSS_add_homework_annotated_image`（ADD COLUMN IF NOT EXISTS）
- [ ] 1.3 `src/schemas/homework.ts` 新增 `annotationDataSchema`（z.discriminatedUnion shapes）；`saveAnnotationSchema` 改三字段
- [ ] 1.4 `src/services/homework.service.ts` `saveAnnotation` 改三字段；`signAttachments` 同时签 `annotatedFileUrl`
- [ ] 1.5 PC `/api/homework-attachments/[id]/annotate` 行级权限收紧（super_admin/campus_admin 直通 + teacher 行级校验）
- [ ] 1.6 新增 `/api/wechat/mini/homework-attachments/[id]/annotate`（withMiniAuth + 教师行级校验）
- [ ] 1.7 `scripts/verify-annotate-dev.mjs` dev 全绿（PC + mini 双 API 调通 + 三字段写库 + 非本班教师 403）

### 阶段 2：小程序（Taro）
- [ ] 2.1 `ems-mini/src/utils/annotation.ts` 共享渲染/序列化/撤销栈
- [ ] 2.2 `ems-mini/src/pages/homework/annotate.tsx` 全屏批注页 + Canvas 2D + 工具栏 + canvasToTempFilePath + 七牛直传 + PUT annotate
- [ ] 2.3 `grade.tsx` 学生提交图角标按钮跳 `annotate?id={attachmentId}`，已批注图显角标
- [ ] 2.4 `detail.tsx`（家长视角）优先显示 `annotatedFileUrl`，fallback `fileUrl`

### 阶段 3：PC（Next.js + shadcn）
- [ ] 3.1 `src/components/homework/annotation-canvas.tsx` 原生 canvas + pointer events，props: imageUrl/initialAnnotations/onSave
- [ ] 3.2 `src/components/homework/annotate-dialog.tsx` shadcn Dialog 包壳 + 工具栏 + 上传 + PUT annotate
- [ ] 3.3 `src/app/(dashboard)/classes/[id]/homework-detail-dialog.tsx` 学生图旁加「批注」按钮，弹 annotate-dialog

### 阶段 4：验证 + 部署
- [ ] 4.1 `scripts/verify-annotate-pc-dev.mjs` Playwright 跑教师登录→批注→保存→刷新闭环
- [ ] 4.2 `./deploy.sh prod ssh-deploy` + `scripts/verify-annotate-prod.mjs` 全绿 + ssh psql 验 migration 上线
- [ ] 4.3 lessons.md 沉淀（双轨架构 + 双端 canvas 渲染统一）+ MEMORY.md 进度同步

---

## 小程序 UI/UX 重构 — 工作台 + 设置（方案 B 动态文案）

> 日期：2026-05-16
> 决策：保留原生 tabBar，setTabBarItem 动态改第一个 tab 文案；工作台按角色化首屏全部重构
> 用户确认：✅

### 目标
- tab1 文案动态：审批人="审批" / 教师/家长="作业" / 销售="销售" / 财务="财务" / 默认="工作台"
- tab2 固定"设置"（搬 mine 页的协议/隐私/退出/注销）
- 工作台按角色渲染首屏，删除独立"我的孩子"页

### 角色判定规则（按优先级）
1. `userType=parent` → workbench=parent / tabLabel=作业
2. 命中 `DiscountPolicy.approverUserId=userId` → approver / 审批
3. roles 含 teacher → teacher / 作业
4. roles 含 finance → finance / 财务（占位）
5. roles 含 sales → sales / 销售（占位）
6. 默认 → default / 工作台

### 任务
- [ ] 后端：`GET /api/wechat/mini/me/workbench` + `services/mini-workbench.service.ts`
- [ ] 前端：`app.config.ts` 改 tabBar 路径
- [ ] 前端：`app.ts` onLaunch+onShow 调 workbench 接口 → setTabBarItem + setTabBarBadge
- [ ] 前端：新建 `pages/workbench/index.tsx` 单页按角色 switch 渲染（approver/teacher/parent/sales/finance/default）
- [ ] 前端：新建 `pages/settings/index.tsx`（顶部角色徽章 + 协议/隐私/退出/注销）
- [ ] 删除 `pages/mine/index.tsx`、`pages/homework/index.tsx`
- [ ] login 跳转目标改为 workbench
- [ ] 验证：`scripts/verify-mini-workbench-dev.mjs` + 开发者工具实测三角色
- [ ] dev/prod 部署 + lessons.md 沉淀

---

## 校英 SchoolIn — 销售校友查询功能（规划稿，待 ✅ 后执行）

> 日期：2026-05-16
> 类比：LinkedIn → SchoolIn；学生外校 + 班级是天然「同学社交图谱」
> 用户决策已收到（七项主决策 + 四项细节决策，全部 ✅）：
> ① 入口=学校+班级 ② 可见字段=最小展示型 ③ 班级=立即归一化 ④ 小程序=销售工作台首屏 ⑤ 数据范围=所有未删除学生（含 Lead） ⑥ 列表=两段式（同班同学+同校其他班） ⑦ 仅学校+班级入口（无姓名反查）
> A. PC 端入口=「学员管理」分组子菜单（不放营销下） B. 归一化覆盖=小学/初中/幼儿园（不含高中、不含学前教育细分） C. 审计日志保留 1 年 + cron 定期归档 D. 小程序销售工作台同时给「未跟进线索数」「今日新增 Lead」占位卡片预留位（MVP 数字不接通，UI 先占）

### 0. 核心数据洞察（动手前的事实校准）
- 学生「外校」字段链：`StudentDetail.campusSchoolId` → `CampusSchool(campusId,schoolDictId)` → `SchoolDict(全公司学校字典)`
- 学生「班级」字段：`StudentDetail.schoolClass: VARCHAR(100)` 纯文本 + `grade: VARCHAR(50)`，**写法不统一**（如「三年级2班」/「3(2)班」/「3-2」可能并存）
- 「同一所学校」在不同校区会重复出现于 `CampusSchool`（同 schoolDictId、不同 campusId）。聚合必须按 **schoolDictId**，否则珠海一中初一(2)班的学生会被拆到多个校区入口
- 当前销售行级过滤位置：`student.service.queryStudents` `where.lead = { salesUserId }`。**SchoolIn 必须显式 bypass，service 入口单独写不复用此函数**（避免后续重构无意收紧）

### 1. 数据层
- **schema 改动**（`prisma/schema.prisma` StudentDetail）：
  - `normalizedGrade Int?`（如 3 表示三年级，0=幼儿园小班、99=高三映射后续定）
  - `normalizedClassNo Int?`（班号，如 2）
  - `@@index([campusSchoolId, normalizedGrade, normalizedClassNo])` 校英主查询索引
- **新建 `lib/school-class-normalize.ts`**：
  - **归一化范围（决策 B）**：仅覆盖幼儿园 / 小学 / 初中 三档
    - 幼儿园：小班=-3 / 中班=-2 / 大班=-1（负数标识学前段，便于排序）
    - 小学：一年级=1 ... 六年级=6
    - 初中：初一=7 / 初二=8 / 初三=9（"七年级/八年级/九年级"等价写法兼容）
    - **高中不在归一化范围**：解析返 null（落入「未识别班级」分组），UI 不报错
  - `normalizeGrade(text): number | null` — 解析「三年级/3年级/小学三/初一/七年级/大班」等中文+阿拉伯混写；高中相关写法（高一/高二/10年级/11年级）一律 null
  - `normalizeClassNo(text): number | null` — 解析「2班/二班/(2)/-2/2 班/二 班」
  - 解析失败返 null，原字段照旧落库（不强制要求所有学生都能归一化）
  - 单元测试覆盖 20+ 写法 + 高中显式 null 断言
- **migration**：
  - `20260516xxxxxx_add_normalized_school_class`：ADD COLUMN + CREATE INDEX
  - 走 `npm run db:migrate`（铁律 19，禁止 db push）
- **回填**：
  - 学生 create/update 服务层（`student.service.ts` 已有 createStudent/updateStudent）调用 normalize 写入两字段（写时归一化，避免事后扫表频繁）
  - 一次性 admin API `POST /api/admin/backfill-normalized-school-class`：遍历全量 StudentDetail，dry-run 默认 true，输出解析失败的学生 ID 列表给运营人工补
- **不动**：`schoolClass` `grade` 原字段保留，老 UI 继续读写，归一化是「增量旁路索引」

### 2. Service 层
新建 `src/services/schoolin.service.ts`，**三个出口**：

```ts
// 出口 1：列出销售可选学校（按销售自己的校区先排，再列其他校区有学生的学校；高频学校在前）
listSchools(params: {
  userId: string;
  city?: string;          // 可筛选城市
  district?: string;
  keyword?: string;       // 学校名模糊
  page: number; pageSize: number;
}): Promise<{ data: Array<{ schoolDictId, name, level, city, district, studentCount }>, total }>

// 出口 2：列出某学校已有学生的所有班级（按 grade desc → classNo asc，含未归一化兜底「未识别班级」分组）
listClassesBySchool(params: {
  schoolDictId: string;
}): Promise<{ data: Array<{ normalizedGrade, normalizedClassNo, rawSchoolClass, studentCount }> }>

// 出口 3：核心 — 列出某班学生 + 同校其他班学生（两段返回）
listClassmates(params: {
  schoolDictId: string;
  grade: number; classNo: number;   // 参照班级
  page: number; pageSize: number;
}): Promise<{
  sameClass: Array<StudentBrief>;       // 同班同学
  otherClasses: Array<StudentBrief>;    // 同校其他班（按 grade 同→近→远，再 classNo asc）
  sameClassTotal: number;
  otherClassesTotal: number;
}>

type StudentBrief = {
  id: string;
  name: string;
  grade: string | null;            // 原字段（显示用，未归一化的就显示原文）
  schoolClass: string | null;      // 原字段
  campusName: string;              // 教学校区名
  salesUserNickname: string | null;  // 课程顾问昵称（拓客线索）
  // 显式不返回：mobile / parentName / parentMobile / studentId 之外的任何隐私字段
};
```

**关键约束**：
- 三个出口**全部不带 sales 行级过滤**（service 入口单独写，参数无 salesUserId），完全 bypass
- 学生范围：`Student.deletedAt: null`，含 Lead/已签单/已上课全状态
- 聚合按 `schoolDictId` 不按 `campusSchoolId`（跨校区学校合并）

### 3. API 层
**PC 端**（withAuth + 新权限 `schoolin:read`）：
- `GET /api/admin/schoolin/schools?city=&keyword=&page=&pageSize=`
- `GET /api/admin/schoolin/schools/:schoolDictId/classes`
- `GET /api/admin/schoolin/classmates?schoolDictId=&grade=&classNo=&page=&pageSize=`
- 权限默认授予：sales / super_admin / campus_admin（在 `lib/permissions.ts` 配 ROLE_PERMISSIONS）

**小程序端**（withMiniAuth + `userType==="staff"` + `roles includes "sales"` 三层守卫）：
- `GET /api/wechat/mini/schoolin/schools`
- `GET /api/wechat/mini/schoolin/schools/:id/classes`
- `GET /api/wechat/mini/schoolin/classmates`

**响应统一**：`{ success: true, data: ..., meta: { total, page, pageSize } }`

### 4. PC UI（admin/schoolin）
**入口**（决策 A）：`src/app/admin/layout` 侧边栏「**学员管理**」分组下新加「校英 SchoolIn」菜单，icon=`Network` 或 `Users2`（与学生/班级菜单同组，强化"以学生社交关系拓客"的归属感）

**布局**：三栏式
```
┌─ admin/schoolin ─────────────────────────────────────────────────────────┐
│ ┌─ 左栏 (240px) ─┐ ┌─ 中栏 (280px) ─┐ ┌─ 右栏 自适应 ──────────────────┐│
│ │ 学校选择        │ │ 班级列表        │ │ 学生卡片网格                    ││
│ │ ─────────────  │ │ ─────────────  │ │ ─────────────────────          ││
│ │ [城市] [区]    │ │ 三年级 1班 12人 │ │ 同班同学 (X)                    ││
│ │ Combobox       │ │ 三年级 2班 15人 │ │ ┌──┐ ┌──┐ ┌──┐               ││
│ │ 搜索学校名      │ │ 三年级 3班 9人  │ │ │张三│ │李四│ │王五│            ││
│ │                │ │ 四年级 1班 10人 │ │ └──┘ └──┘ └──┘               ││
│ │ 已选: 香洲一小  │ │ 未识别班级 3人  │ │                                ││
│ │ (总 187 学生)  │ │                │ │ 同校其他班 (Y)                  ││
│ │                │ │                │ │ 三(1)班 / 三(3)班 / 四(1)班...  ││
│ └────────────────┘ └────────────────┘ └────────────────────────────────┘│
└──────────────────────────────────────────────────────────────────────────┘
```

**学生卡片**（shadcn Card）：
- 头像（initial 字母大块）+ 姓名（粗）+ 年级班级 + 校区 Badge + 课程顾问昵称（小灰字）
- hover 显示「联系课程顾问」按钮 → 跳转用户详情 / 复制顾问微信号（仅显示，不暴露学生家长 PII）
- **不可点击学生卡片打开学生详情页**（避免绕过隐私设计）

**交互细节**：
- URL 同步：`/admin/schoolin?schoolDictId=xxx&grade=3&classNo=2` 便于分享
- 空态：①未选学校→引导文案「先在左侧选择一所学校查看该校学生」 ②学校 0 学生→「该校尚无学生数据」 ③班级无同班→「该班无其他学生，下方为同校其他班」

### 5. 小程序 UI（销售工作台首屏）
**改 mini-workbench.service.ts**：
- sales 分支 `badge` 改为「未识别班级学生数」或保持 0（占位决定 MVP 不显示）

**新建 sales-view.tsx**（参考 teacher-view.tsx 模式，决策 D：MVP 给三张卡片，校英主功能 + 两张占位 KPI）：
```
┌─ 工作台「销售」首屏 ──────────────┐
│ ┌─ 角色头卡 ─────────────────────┐│
│ │ 你好，张销售                    ││
│ │ 校区：珠海香洲 · 课程顾问       ││
│ └────────────────────────────────┘│
│                                    │
│ ┌─ 占位 KPI 双卡片（横向 2 列） ──┐│
│ │ ┌────────────┐ ┌────────────┐ ││
│ │ │ 未跟进线索  │ │ 今日新增Lead│ ││
│ │ │   —        │ │   —        │ ││
│ │ │ (即将上线)  │ │ (即将上线)  │ ││
│ │ └────────────┘ └────────────┘ ││
│ └────────────────────────────────┘│
│                                    │
│ ┌─ 校英 SchoolIn 主功能卡 ───────┐│
│ │ 🌐 查找学生校友                 ││
│ │ 通过同校同班关系拓客            ││
│ │ [立即进入 →]                   ││
│ └────────────────────────────────┘│
└────────────────────────────────────┘
```

**占位卡片实现约定**（决策 D）：
- 数字位显示「—」灰色文字 + 角标 `即将上线`
- 卡片**可点击但 toast.info「该功能即将上线」**，不跳转避免误用
- 后续接通时只需替换 `value` 数据源 + 移除 toast，UI 结构不变
- 写 TODO 注释：`// TODO(sales-kpi): 接通 GET /api/wechat/mini/sales/kpi`

**二级页流程**：
1. `pages/schoolin/school-picker` — 学校选择
   - 顶部城市/区下拉（Picker）
   - SearchBar 输学校名
   - 列表项：学校名 + level Badge + 学生数 + 城市/区
   - 点击 → push class-list
2. `pages/schoolin/class-list` — 班级列表
   - 顶部固定卡片：学校名 / 总学生数 / 当前城市
   - 卡片列表：年级班级 + 学生数 → push classmates
3. `pages/schoolin/classmates` — 同班+同校其他班
   - 顶部固定参考卡：XX 学校 三(2)班
   - 段 1「同班同学 N 人」横向滚动学生卡片
   - 段 2「同校其他班 M 人」按年级分组列出（grade desc，与 PC 端一致）
   - 学生卡片：姓名 + 年级班级 + 校区 + 课程顾问（不可点击避开 PII）
   - 长按学生卡片复制「学生姓名+学校+班级」到剪贴板（销售自己外渠跟进用）

### 6. 合规与审计
- 新建 `services/schoolin-audit.service.ts`（或复用现有审计表）：
  - 表 `SchoolInAuditLog`: id / userId / action(`view_school`|`view_class`|`view_classmates`) / targetSchoolDictId / grade / classNo / resultCount / ip / ua / createdAt
  - 三个 service 出口结尾 fire-and-forget 写日志（不阻塞响应）
  - admin 后台「系统管理」加查询入口，按 userId/日期范围筛选
- **保留期 1 年 + 归档**（决策 C）：
  - 新建 `scripts/cron/archive-schoolin-audit.mjs`：每周一凌晨跑，把 createdAt < now - 365d 的记录导出到 `archive/schoolin-audit-YYYY-MM.jsonl.gz` 后从主表删除
  - VPS crontab 注册：`0 3 * * 1 cd /app && node scripts/cron/archive-schoolin-audit.mjs >> /var/log/cron-archive.log 2>&1`
  - 归档文件本地保留 + 周期性 rsync 到冷备份目录（暂不引入 S3 上传）
- **风控阈值**（后续策略，MVP 仅采集）：日访问 >100 班级、跨校区访问占比 >80% 触发告警

### 7. 权限新增（`lib/permissions.ts`）
- 新 permission：`schoolin:read`
- ROLE_PERMISSIONS 加：sales / super_admin / campus_admin → `schoolin:read`
- 不加给 teacher / finance / receptionist

### 8. 任务清单（与本会话 TaskCreate 一致）
- [x] 数据层：班级归一化字段 + migration + lib/school-class-normalize.ts + 解析单测（27/27 ✅）
- [x] Service 层：schoolin.service.ts 三出口（含 SQL 三值逻辑陷阱修复：NOT-AND → OR-OR-IS-NULL）
- [x] API 层：PC 3 个 + Mini 3 个 + 权限 schoolin:read（sales/super_admin/campus_admin）
- [x] PC UI：admin/schoolin 页（三栏式 + URL 同步 + 学生卡片不可点击不显示 PII）
- [x] 小程序 UI：销售工作台 sales-view + 3 个二级页（school-picker / class-list / classmates）+ 占位 KPI 双卡片
- [x] 合规与审计：SchoolInAuditLog 表 + fire-and-forget 写日志 + 审计字段 (userId/action/source/targetSchoolDictId/grade/classNo/resultCount/ip/ua/createdAt)
- [x] dev 验证：`scripts/verify-schoolin-dev.mjs` 18+ 断言全绿（覆盖 schools/classes/classmates 三接口 + 字段白名单 + 销售突破行级 + Mini API + teacher 403 拒绝 + 审计落库）
- [x] prod 部署（两轮：① 初版上线 ② 加纯数字解析规则修复 prod 真实数据写法）+ verify-schoolin-prod.mjs 14/14 全绿
- [x] lessons.md #155 沉淀（14 条要点 — 含 prod 真实数据揭露 + 两步回填 SOP + ssh escape 陷阱）
- [x] 一次性回填存量：23 条 student_details 已归一化（井岸一小 20 学生从 1 个未识别桶 → 拆分为 11 个班级）
- [x] admin 审计查询入口：`/api/admin/schoolin/audit-logs` (settings:read) + PC `/schoolin/audit` 列表页（筛选用户/行为/日期+分页）+ 主页右上角入口。**修过 paginated(data,total,page,pageSize) 参数错位 bug**（dev/prod verify 因 total=1 没暴露 lessons #155 末段沉淀）
- [x] 小程序 Taro build 产物：`cd ems-mini && npm run build:weapp` → dist/ 720KB 含 schoolin 3 页 + sales-view（待用户在微信开发者工具打开 ems-mini 目录上传体验版）

### 9. 风险与缓解
| 风险 | 缓解 |
|------|------|
| 班级归一化失败的学生在 SchoolIn 查不到 | UI 列出「未识别班级 X 人」灰色分组 + admin 后台导出未识别学生列表给运营手动修 |
| 销售大批量挖友商客户 | 审计日志 + 后续风控阈值告警；UI 不暴露家长 PII 让"挖"成本变高（销售只能找系统内课程顾问协作） |
| 跨校区学校名同名歧义 | 学校字典 (city, name, level) 已是唯一约束，前端 Select 项显示 `城市·区·学校名 (level)` |
| 新增字段对老 student.service 创建/更新影响 | 写归一化失败回 null 不阻塞主流程；老 UI 不读新字段无回归 |

### 10. 不做的事（明确划界）
- ❌ 不做姓名反查（用户决策）
- ❌ 不做家长 PII 暴露（用户决策）
- ❌ 不做「请求转介绍」「分享名片」等 social action（MVP 范围外）
- ❌ 不修改销售在「学生列表」页的行级过滤（销售在自己列表里仍只看自己名下，SchoolIn 是独立入口）
- ❌ 不动 schoolClass / grade 原字段（避免破坏现有 UI）



---

# 已消耗课时订单 退费/转期完善（2026-05-16 启动）

> **用户决策（已确认）**：C1（教材已确认不退）+ B1（拆期补满）+ D2（rolling/seasonal 统一服务路径）
> **附加约束**：① 退费金额是谈判结果（理论值 + 实付 + 差额原因，与 refundType=3 整单退一致） ② 退期 = 退班（学生退了某期自动退出该期已加入班级）

## 1. 现状摘要（基于代码调研）

| 退费类型 | 已消耗时 | 算法 | 备注 |
|---|---|---|---|
| 整单退 refundType=3 | ✅ **已支持** | 按 (periodHours-consumedHours)/periodHours 折算学费 + 教材按 textbookRevenueRecognized 二值判定 | 已有 plan.actualTotal / theoreticalTotal / difference / differenceReason 谈判机制 |
| 按期退 refundType=2 | ❌ **硬拒绝** | finance-refund.service.ts:707, 804 守卫 `if (p.consumedHours > 0) throw ...` | 本期改造目标 |
| 转期 same/upgrade/downgrade | ❌ **硬拒绝** | period-transfer.service.ts:60 守卫 | 本期改造目标 |

教材"已消耗"信号：`OrderItemPeriod.textbookRevenueRecognized` 在该期 consumedHours 首次从 0→>0 时由 `consumePeriodsForOrderItem`（class-hour-balance.service.ts:507-524）一次性置 true。规则不动。

## 2. 新增需求边界

### 需求 A：按期退「未消耗部分」（rolling + multi-seasonal）
- rolling 单（截图 #1，160/160 消耗 2 节）：单期退 = 退剩余 158 节学费
- multi-seasonal 单（截图 #4，#2 春期 30 节消耗 4 节）：可单独退该期剩余 26 节学费
- 教材已确认收入则 0 退（C1）；未确认则全退

### 需求 B：转期补满（multi-seasonal）
- 例：春期 30 节消耗 4 节，要转秋期
- 原期保留 4 节（已上课记录留底）+ 新建期承载满 30 节（26 节按原期单价沿用 + 4 节按目标期单价补差）
- 教材：原期教材已用部分留在原期；如换季同教材沿用；如换教材且原期未确认则 ref 期教材重购
- 复用 v2.0~v2.3 same/upgrade/downgrade 三分支

### 需求 C：谈判金额（两条路径统一）
- service 算「理论建议值」
- 销售/运营在 Dialog 输入「实际金额」+「差额原因」（actual≠theoretical 必填）
- actual > theoretical（多退）仅 super_admin/campus_admin 可提交
- 与 refundType=3 完全对齐

### 需求 D：退期 = 退班
- 退费审批通过后，若该期 classId 非空，自动把学生从该班 ClassStudent.status 1→2
- 转期审批通过后，若原期 classId 非空，同步退班
- 守卫：若学生在该班还有「其他订单/期」处于 active（status=1 且 consumedHours<periodHours 且 refundedAt=null）则不退（避免误退）

## 3. 数据模型变更（最小动作）

### 3.1 OrderItemPeriod 新增字段
```prisma
model OrderItemPeriod {
  // ... 现有字段
  originPeriodHours    Int?      // 拆期前的原始 periodHours（审计；null=从未拆过）
  splitFromTransferAt  DateTime? // 拆期发生时间（审计；null=未拆）
  transferredFromPeriodId String? // 仅新建的"补满期"有值，指向源期
}
```
- `periodHours` 字段语义不变：**始终代表当前期的有效课时数**（拆期后原期 periodHours 缩水到 consumedHours）
- 选班守卫 `periodHours - consumedHours ≥ cls.deduct` 自然兼容（原期缩水后 remain=0 不会再被入班）

### 3.2 PeriodTransfer 新增字段
```prisma
model PeriodTransfer {
  splitMode             String  @default("whole") @db.VarChar(20) // whole | partial
  consumedHoursAtSplit  Int?    // partial 模式记录拆期时刻的已消耗课时（审计）
  newPeriodId           String? @unique // partial 模式指向新建的承载期
}
```

### 3.3 Refund.plan 字段扩展（refundType=2）
```typescript
type PeriodRefundPlanV2 = {
  mode: "full" | "partial"; // full=未消耗整期退（向后兼容） partial=已消耗按未消耗折算
  perPeriod: Array<{
    orderItemPeriodId: string; seqNo: number;
    periodHours: number; consumedHours: number; remainsHours: number;
    tuition: number; textbookPaid: number; textbookRevenueRecognized: boolean;
    theoreticalTuition: number;   // floor(tuition × remains / periodHours)
    theoreticalTextbook: number;  // textbookRevenueRecognized ? 0 : textbookPaid
    theoreticalSubtotal: number;
  }>;
  theoreticalTotal: number;
  actualTotal: number;            // 谈判后实付（销售/运营输入）
  difference: number;             // actualTotal - theoreticalTotal
  differenceReason?: string;      // actual≠theoretical 必填
  comment?: string;
};
```
- 与现有 refundType=3 的 `OrderRefundPlan` 结构高度一致，便于审批 UI 复用

### 3.4 Migration
- `npm run db:migrate` 生成正式 migration（铁律 19）
- 字段全部可空，无回填风险
- `db:check-drift` 校验

## 4. Service 层改造点（精确文件:行号）

### 4.1 finance-refund.service.ts

| 函数 | 改造 |
|---|---|
| `previewPeriodRefund(input)` **【新增】** | 接 orderItemId + seqNos[]，返回 PeriodRefundPlanV2（不含 actualTotal）+ 校验 rolling/seasonal 统一 |
| `createPeriodRefundRequest(input + actualTotal + reason)` 行 685-776 | ① 删除 `consumedHours > 0` 守卫（行 707） ② 复用 calcPerPeriod 公式（与整单退一致） ③ 接 actualTotal + differenceReason，actualTotal > theoreticalTotal 抛错（API 路由层判权限） ④ plan 写新结构 |
| `approvePeriodRefund(refundId)` 行 779-905 | ① 删除二次守卫（行 804） ② 按 actualTotal 折算每期实退（mode=partial 时 OrderItemPeriod.periodHours 缩水到 consumedHours + tuition 缩水到已消耗对应金额） ③ ClassHour 同步扣减（净变化） ④ **新增：调用 `detachStudentFromClassIfNoActivePeriod(tx, period.classId, studentId)`** ⑤ rolling 单期/所有期退完触发 Order.status 10→40 |

### 4.2 period-transfer.service.ts

| 函数 | 改造 |
|---|---|
| `previewTransfer(req)` 行 47-115 | ① 删除 `consumedHours > 0` 守卫（行 60） ② consumedHours>0 时返回 splitMode='partial' + 拆期金额预算 ③ rolling 仍拒绝（行 62-64 保留） |
| `transferPeriod(req)` 行 120-205 | ① settleTransferInTx 接 splitMode 参数 ② partial 模式拆期算法（见 4.4） ③ partial 模式同步退原班 |
| `activatePendingTransfers(orderId)` 行 281-322 | partial 路径二次校验 consumedHours 未变 |
| `completeDowngradeTransfer(refundId)` 行 325-362 | partial 路径同步退原班 |

### 4.3 新建 helper `lib/class-student-helpers.ts`
```typescript
/**
 * 学生在指定班级若已无其他 active OrderItemPeriod（status=1 且 consumedHours<periodHours 且 refundedAt=null），
 * 把 ClassStudent.status 1→2；否则保留。返回 detached 布尔值 + reason。
 */
export async function detachStudentFromClassIfNoActivePeriod(
  tx: Tx, classId: string, studentId: string
): Promise<{ detached: boolean; reason: string }>;
```

### 4.4 拆期算法（核心，service 内部）
设原期 P1: { seqNo:2, season:春, periodHours:30, consumedHours:4, tuition:¥3098, textbookPaid:¥100, textbookRevenueRecognized:true, classId:C1 }

转秋期目标 P2_ref: { tuition:¥3098, periodHours:30, textbookGoodsId:同 }

```
原期单价 = 3098 / 30 = 103.27 元/节
待转课时 = 30 - 4 = 26 节
待转学费 = floor(3098 × 26 / 30) = 2685 元（留在原期的学费 = 3098 - 2685 = 413 元）
目标期所需 = 3098 元（满 30 节）
学费补差 = 3098 - 2685 = 413 元
教材差 = 0（同教材沿用，原教材留原期）
总差价 = 413 元（upgrade，建议补差订单 ¥413）
```

DB 操作（事务内）：
1. **原期 P1 缩水**：
   - `originPeriodHours = 30`（首次拆才写）
   - `periodHours: 30 → 4`
   - `tuition: 3098 → 413`（缩水到 floor(tuition × consumedHours / periodHours)）
   - `tuitionOriginal: 同比例缩`
   - `textbookPaid: 100 → 100`（教材已确认收入留原期不动）
   - `splitFromTransferAt: now`
   - `classId: null`（已上完原班的课，置 null 防误排）

2. **退出原班**（如 P1.classId 非空）：
   - `detachStudentFromClassIfNoActivePeriod(tx, C1, studentId)`

3. **新建期 P_new**：
   - `orderItemId: 同 P1`
   - `seqNo: 待 reseqOrderItemPeriods 重排`
   - `season: 秋, seasonYear: 2026, periodHours: 30`
   - `tuition: 2685 + 413 = 3098`（来自待转 + 补差）
   - `tuitionOriginal: 同比例`
   - `textbookGoodsId: 同 P1（同教材）或 ref.textbookGoodsId（换教材）`
   - `textbookPaid: 0（同教材沿用） 或 ref.textbookPaid（换教材，未确认时补 ref - 0）`
   - `textbookRevenueRecognized: false`
   - `consumedHours: 0`
   - `classId: req.toClassId 或 null`
   - `transferredFromPeriodId: P1.id`

4. **PeriodTransfer**：
   - `splitMode: 'partial'`
   - `consumedHoursAtSplit: 4`
   - `newPeriodId: P_new.id`
   - 其余字段同 v2.0 三分支

5. **ClassHour 同步**：
   - 净 hours 变化 = 4 (新增的补满课时)
   - 净 tuition 变化 = +priceDeltaCents (补差 413)
   - 调用现有 `syncClassHourForTransfer(tx, orderItemId, deltaCents, transferId, operatorId, description)`，hours 部分需扩展 helper 入参支持

6. **reseqOrderItemPeriods**：按 (season, seasonYear, createdAt) 重排该 OrderItem 下所有期的 seqNo

7. **合同作废重签**：复用现有 `voidAndReplaceAgreementsForPeriod(tx, newPeriodId)` 给新期生成新合同（复用旧 signatureUrl）

### 4.5 谈判金额机制（service 层接口契约）

| 项 | refundType=2（新） | refundType=3（参考） | refundType=4（转期降差） |
|---|---|---|---|
| service 计算 | theoreticalTotal | theoreticalTotal | theoreticalDelta |
| 销售输入 | actualTotal + reason | actualTotal + reason | **不动（差价是算出来的，不谈判）** |
| 超额权限 | actual > theoretical 仅高权限 | 同 | N/A |
| 审批通过后金额 | actualTotal | actualTotal | theoreticalDelta |

注：**转期降差 refundType=4 维持不可谈判**（差价是 SKU 单价计算出来的，谈判会破坏 OrderItem 金额一致性）。如需谈判，走转期撤销 + 走 refundType=2 退期。

## 5. API 路由改造

| 路由 | 改造 |
|---|---|
| `GET /api/refunds/by-period/preview?orderItemId=&seqNos=` **【新增】** | 返回 theoreticalTotal + perPeriod 明细 |
| `POST /api/refunds/by-period` | body 新增 actualTotal + differenceReason；服务端校验：actual > theoretical 时 ctx.role 必须含 super_admin/campus_admin |
| `PATCH /api/refunds/[id]?action=approve` (refundType=2) | 按 actualTotal 走 approvePeriodRefund，触发退班副作用 |
| `POST /api/order-item-periods/[id]/transfer?preview=true` | partial 模式返回 splitMode + perPeriod 计算 + 提示「将拆期 + 退原班」 |
| `POST /api/order-item-periods/[id]/transfer` | 执行 partial（销售/super/campus 都可触发，与 same/upgrade/downgrade 权限一致） |

## 6. UI 改造点

### 6.1 order-items-card.tsx
| 当前 | 改造后 |
|---|---|
| 退费按钮 `disabled={... consumedHours > 0}` 行 183 | 去掉 consumedHours 条件；hover 时 title 显示「将退 X 节剩余」 |
| 转期按钮 `disabled={... consumedHours > 0}` 行 167 | 去掉 consumedHours 条件；保留 isRollingPeriod / refundedAt 守卫 |
| 「已消耗 N 节」徽章 行 128-129 | 不动 |
| Order.status<5 守卫 | 不动（待支付订单仍禁退/禁转） |

### 6.2 PeriodRefundDialog
- 已消耗时显示双栏：
  ```
  ┌──────────────────────────────────────────┐
  │ 第 2 期（2026 春，30 节）                │
  │ 已消耗 4 节 / 剩余 26 节                 │
  │ ─────────────────────────                │
  │ 理论建议退款：¥2,685.00                  │
  │   • 学费：3098 × 26/30 = ¥2,685         │
  │   • 教材：¥0（已确认收入不退）          │
  │ ─────────────────────────                │
  │ 实际退款金额 [____________] ¥           │
  │ 差额原因 [_______________________]       │
  │ ⚠ actual > 理论值需校管/超管提交         │
  └──────────────────────────────────────────┘
  ```
- 多选期时显示总和 + 每期小计
- 提交按钮 disabled 直至 actualTotal > 0 + （差额非 0 时 reason 非空）

### 6.3 PeriodTransferDialog（partial 模式）
- 三栏对照：
  ```
  ┌─────────────┬─────────────┬─────────────┐
  │ 原期 #2 春   │ 新期 #2′ 秋  │ 补差        │
  ├─────────────┼─────────────┼─────────────┤
  │ 30 → 4 节   │ 满 30 节    │ ¥413        │
  │ 学费 ¥413   │ 学费 ¥3098  │ upgrade     │
  │ 教材 ¥100   │ 教材 ¥0     │ 补差订单     │
  │ 班级 C1 退  │ 班级 待选   │             │
  └─────────────┴─────────────┴─────────────┘

  ⚠ 提交后：
   • 学生 张三 自动退出班级 C202xxx
   • 创建补差订单 OT202xxx ¥413
   • 客户支付后立即生效
  ```
- toClassId 选项默认空（家长后续再排班）
- 同 v2.0~v2.3 路径回流

## 7. 测试矩阵（dev verify-partial-refund-transfer-dev.mjs）

| # | 场景 | 预期 |
|---|---|---|
| 1 | rolling 单 158/160（消耗 2）按期退未消耗 actual=theoretical | Refund 落库 + 审批后 ClassHour-158 + OrderItemPeriod.periodHours=2 + Order 10→40 |
| 2 | rolling 单退费 actual < theoretical（少退¥100） | 销售可提交，diff=-100，reason 必填 |
| 3 | rolling 单退费 actual > theoretical（多退¥100） | sales 提交报 403；super_admin 通过 |
| 4 | rolling 单退费后学生退班 | ClassStudent.status 1→2 |
| 5 | multi 春期 30/4 按期退未消耗 | 学费退 2685 + 教材 0；原期缩水 30→4 + tuition→413 |
| 6 | multi 春期 30/4 转秋期 partial same | 原期 4 节留 + 新期 30 节建 + 教材沿用 + 退原班 + reseq |
| 7 | multi 春期 30/4 转春期 partial upgrade | 补差订单 ¥413 + 待支付 + pending |
| 8 | multi 春期 30/4 转暑期 partial downgrade | Refund(refundType=4) 创建 + 待审批 |
| 9 | multi 学生在原班还有别的 active 期 → 退费 | ClassStudent 保留（detachIfNoActive 守卫） |
| 10 | multi 转期换教材 + 原期教材已确认 | 报错「已确认收入不可换」 |
| 11 | 多期全退完 | Order 10→40 |

## 8. 灰度策略
- 灰度方式：先 dev 全绿 → prod ssh-deploy → 只读 prod 验证（preview API 不落库）→ 真实订单走完整闭环用 verify-prod 脚本，命中后立即用 ssh+psql 二次核对 DB 一致性
- 回滚预案：所有 schema 字段可空，service 增量；如发现拆期算法错误，立即在 service 入口加 `if (consumedHours > 0 && !FLAG_PARTIAL_REFUND) throw "暂不支持"` 守卫快速回退
- 不动现有未消耗的 refundType=2/转期路径（mode='full'/'whole' 完全向后兼容）

## 9. 任务清单（与 TaskCreate #1-#9 一致）
- [x] #1 写完整规划文档（本节）
- [x] #2 schema 变更 + migration `20260516180000_add_partial_split_for_refund_transfer`（OrderItemPeriod 3 字段 + PeriodTransfer 3 字段）
- [x] #3 finance-refund.service.ts 改造：plan V2 + actualAmount 谈判 + V1/V2 兼容 + 退班副作用
- [x] #4 period-transfer.service.ts 改造：previewTransfer 分流 + transferPeriod 6 分支（whole×3 + partial×3）+ settleTransferInTx partial 拆期 + activate/complete 兼容 partial + ref 期守卫
- [x] #5 detachStudentFromClassIfNoActivePeriod helper（lib/class-student-helpers.ts）
- [x] #6 order-items-card.tsx 解锁按钮（按钮文案区分「拆期转」「退未消耗」）
- [x] #7 PeriodRefundDialog 重写（按整单退模板）+ PeriodTransferDialog 加 partial 三栏对照
- [x] #8 dev verify-partial-refund-transfer-dev.mjs 13/13 全绿 + verify-partial-transfer-dev.mjs 8/8 全绿
- [x] #9 prod ssh-deploy + verify-partial-refund-transfer-prod.mjs 7/7 全绿（含 ref 期守卫触发证据）+ lessons #158 沉淀

## 10. 不做的事（明确划界）
- ❌ rolling 课程不支持「转期」（rolling 无 season，period-transfer.service.ts:62-64 守卫保留）
- ❌ refundType=4（转期降差）的金额不可谈判（差价由 SKU 单价算出，谈判会破坏 OrderItem 金额一致性）
- ❌ 教材按未消耗比例折算退（C2 方案被否决，统一 C1 与整单退一致）
- ❌ 拆期时不动原期已上 4 节的 Attendance 记录（历史考勤留底）
- ❌ 不动 Order/Payment/Refund 主流程状态机（仅扩展 plan 字段语义 + 副作用范围）
- ❌ 不引入 feature flag（B1 拆期路径是 consumedHours>0 时的唯一新路径，没有 toggle 必要）

## 11. 风险与缓解
| 风险 | 缓解 |
|---|---|
| 拆期后 ClassHour.period 与 sum(OrderItemPeriod.periodHours) 不一致 | service 入口 + 出口断言 sum 校验；ledger 写入 description 明确记录"拆期同步" |
| 学生在原班还有别的订单期 → 误退班 | detachStudentFromClassIfNoActivePeriod 守卫多查一层；dev 测试用例 #9 验证 |
| actual 谈判金额录入错误（如人手误输 ¥3098 → ¥30980） | UI 提示「差额 ¥27,882 异常，请确认」+ 服务端 actualTotal > theoreticalTotal × 10 报错 |
| 教材已确认收入但销售误以为可退 | UI 明确显示「教材 ¥0（已确认收入不退）」灰显且不可改 |
| 拆期事务时间长（含合同重签 + ClassHour 同步 + ClassStudent 退班 + reseq） | 所有操作在单事务内；PDF 生成 fire-and-forget 出事务（沿用 v2.1 模式） |


---

## 课时余额提醒闭环（2026-05-17 启动，等待用户审批）

**背景**：用户三需求 — ① SDA 学生总课时 ≤24 提醒销售续费 ② 学生总课时 ≤4 提醒家长续费 ③ 入班/扣课时校验余额，余额不足自动退班。覆盖 rolling + multi-seasonal 双形态。

**勘察结论**（来自 Explore agent + 三大文件 Read）：
- ✅ `checkAndNotifySalesLowBalance(classHourId)` 已存在，阈值 env=24，同日去重，模板已配
- ❌ **批量点名 `batchAttendance` 漏调销售提醒**（生产 bug！只在 modifyAttendance/class-hour-adjust 调用）
- ⚠️ `sendLowBalanceNotification` 家长版函数已存在但**无调用方**（孤儿）
- ✅ `batchAttendance:84-101` 已实现自动退班 `totalRemains ≤ deduct → ClassStudent 1→2`，但口径是 Course 维度（非当期）
- ❌ 站内消息中心 + PC 工作台徽标完全缺失
- ✅ `detachStudentFromClassIfNoActivePeriod` helper 已有但 batchAttendance 没用

**用户决策**：
1. 聚合口径 = 按形态分桶（rolling/seasonal 各算）
2. 触发 = 实时（扣课时时检查）
3. 通知载体 = 微信订阅消息 + 站内消息中心（新建 Notification 表）+ PC 工作台徽标
4. 入班校验 = 保持现状（跳过+toast 警告，lessons #142 设计）
5. 自动退课口径 = 升级为「当期 periodHours - consumedHours < class.deduct」+ 走 detach helper
6. 多形态去重 = 任一桶 ≤ 阈值都发，去重按「学生+sales+形态」

### 实施清单（待用户批准）

#### Phase A：schema + env（基础设施）
- [ ] A1: 新建 `Notification` 表：`id / userId? / memberUserId? / type / title / body(Json) / relatedType / relatedId / readAt / createdAt`，加复合索引 `[userId,readAt]` + `[memberUserId,readAt]`
- [ ] A2: migration `add_notification_table`（npm run db:migrate）
- [ ] A3: env 加 `PARENT_RENEWAL_URGENT_THRESHOLD=4`（.env.development + .env.production）

#### Phase B：service 改造（核心）
- [ ] B1: `class-hour-balance.service.ts` 加 `getBalanceByDeliveryMode(client, studentId, courseId)`：join `OrderItem.sku.seasonality` 分桶 `{ rolling: BalanceSummary, seasonal: BalanceSummary }`；孤儿 ClassHour（orderItemId=null）兜底归 seasonal 桶
- [ ] B2: 重写 `checkAndNotifySalesLowBalance`：分桶判定，任一桶 ≤24 触发；去重键加 `deliveryMode` 维度（`type='sales_low_balance', relatedId='${studentId}:${mode}'`）；消息文本「春秋班/暑期班/滚动班 剩余 X 课时」
- [ ] B3: 新增 `checkAndNotifyParentRenewalUrgent(classHourId)`：仿 sales 版本，阈值 4，走 MemberUser；去重 `type='parent_renewal_urgent', relatedId='${studentId}:${mode}'`
- [ ] B4: 两函数都额外写 Notification 表（站内消息），同事务发微信 + 写站内 + 自然日去重共用
- [ ] B5: `schedule-attendance.ts: batchAttendance` 末尾参照 `modifyAttendance`，收集 affected classHourIds，跨学生统一调用 sales + parent 检查
- [ ] B6: `modifyAttendance:204` 补 parent 检查
- [ ] B7: `class-hour-adjust.service.ts:177/183` 补 parent 检查

#### Phase C：自动退课升级
- [ ] C1: `batchAttendance:84-101` 重写：
  - 找当前班对应那期：`ClassHour.orderItemId → OrderItem.orderItemPeriods.where(classId=currentClassId)` 取 seqNo 升序第一条 active 期
  - 判定 `period.periodHours - period.consumedHours < class.deduct`
  - 调 `detachStudentFromClassIfNoActivePeriod(tx, classId, studentId)` 退班（自带跨期保护）
- [ ] C2: `modifyAttendance:185-200` 同步升级
- [ ] C3: ⚠️ 评估 prod 影响面：跑只读 SQL 找当前已被退班但「当期还有余额」的学生数 → 报用户决定是否「复活」

#### Phase D：UI 工作台徽标 + 站内消息中心
- [ ] D1: 扩展 `mini-workbench.service.ts` 销售视角 badge：在「未跟进线索数」基础上加「低课时学生数」（未读 Notification 计数）
- [ ] D2: PC `(dashboard)/page.tsx` 加「我的待办」卡片：含「N 个学生课时告急」红点 + 跳转 `/notifications?type=sales_low_balance`
- [ ] D3: PC 顶部 NavBar 加铃铛图标 + 未读 badge（轮询或 Server Action 取数）→ 跳转 `/notifications`
- [ ] D4: 新建 PC `/notifications` 页面（shadcn Table，type filter，行内「已读」按钮，批量已读，分页）
- [ ] D5: 新建 API `GET /api/notifications` + `PATCH /api/notifications/[id]/read` + `POST /api/notifications/mark-all-read`
- [ ] D6: 小程序工作台扩展「站内消息」入口（badge=未读数）+ 新建 `pages/notifications/index.tsx` 列表页

#### Phase E：验证
- [ ] E1: `verify-low-balance-dev.mjs`：12 断言（销售触发分形态各一条 + 家长触发分形态各一条 + 自动退课新口径触发 + 跨期保护不误退 + 同日去重 + Notification 表落库 + 未读 badge 数 + tsc 0 错）
- [ ] E2: tsc + lint pass，部署 dev 跑一遍真实考勤场景
- [ ] E3: ssh-deploy + `verify-low-balance-prod.mjs`：只读 + 业务断言（不破坏现有数据）

### 风险与回滚
| 风险 | 缓解 |
|------|------|
| 自动退课口径升级 → prod 存量学生行为变化 | C3 先跑只读 SQL 评估影响面再决定 |
| Notification 表与 WechatNotification 数据冗余 | 明确分工：WechatNotification=微信推送日志，Notification=站内消息中心，两者独立 |
| 微信模板字段限制（thing 20 字符 / character_string 12 字符） | 复用现有 WECHAT_LOW_BALANCE_TEMPLATE_ID，字段映射已验证（lessons #146） |
| 同学生多形态触发 → 销售一天收两条提醒 | 用户已确认接受（去重按学生+sales+形态） |

### 实施收尾（2026-05-17 19:00 完成）
- [x] A1-A3: schema + migration `20260517100000_add_notification_table` + env 已就绪（CLASS_HOUR_LOW_THRESHOLD=4 + SALES_LOW_BALANCE_THRESHOLD=24 早已配置）
- [x] B1: `getBalanceByDeliveryMode` helper（class-hour-balance.service.ts:54）
- [x] B2: `checkAndNotifySalesLowBalance` 按形态分桶 + 写 Notification 表 + 去重含形态
- [x] B3: `sendAttendanceNotifications` 家长 modeBalanceMap 分桶判定
- [x] B4: `sendLowBalanceNotification` 改 params 对象签名 + 加 deliveryMode + 写 Notification 表
- [x] B5: `batchAttendance` 末尾补 sales + parent 检查（bug 修复）
- [x] B6: `modifyAttendance` 末尾补 parent 检查
- [x] B7: `class-hour-adjust.service.ts` 补 parent 检查 + 新增 `checkAndNotifyParentLowBalance` 对称函数
- [x] C1: `batchAttendance` 自动退课改"当期 periodHours - consumedHours < deduct" + detach helper
- [x] C2: `modifyAttendance` 自动退课同步升级
- [x] C3: ⚠️ prod 影响面评估 — **会复活 0 / 会误退 0**（零风险）
- [x] D1: PC `NotificationBell` 顶栏组件 + 60s 轮询未读数
- [x] D2: PC `/notifications` 列表页（分页 + 类型 filter + 仅看未读 + 全部已读）
- [x] D3: dashboard 首页加「站内消息」卡片（未读数 + 跳转）
- [x] D4: 4 个 PC API（list/unread-count/[id]/read/mark-all-read）
- [x] D5: 小程序 workbench badge 扩展 `notificationUnread` 字段 + 2 个 mini API
- [x] E1: `verify-low-balance-dev.mjs` dev 19 项断言全绿 + `verify-low-balance-ui-dev.mjs` UI 端到端 8/8
- [x] E2: tsc 0 错 + lint 通过
- [x] E3: ssh-deploy prod 部署成功 + migration 已落库 prod
- [x] E4: `verify-low-balance-prod.mjs` Playwright 5/5 全绿
- [x] E5: prod 影响面 SQL（ssh deploy@ems.ben-le.cn）— 4 索引齐全 + 0/0 风险

**Follow-up**：
- ⏳ 小程序前端代码（workbench notificationUnread badge 展示 + notifications 页面）尚未发版，需 `cd ems-mini && npx taro build --type weapp` + 微信开发者工具上传体验版（lessons #154 同款流程）
- ⏳ prod 等待第一波真实低课时学生触发通知后做端到端闭环 smoke

---

## 招新/续费优惠 SKU 化重构 v3（2026-05-17）

### 背景
用户反馈优惠政策 v2 体系（lessons #161）两处不够灵活：
1. SKU 字段 isAnnualPlan 内部命名是「年报」，但 UI 显示「年报 SKU / 仅年报」过于具象 — 未来场景不一定都是「年报」（如学期套餐、季度套餐）
2. 续费优惠走 DiscountPolicyTier 子表（type=3 阶梯）实际不清晰，且 prod 0 条 type=3 政策从未真正启用

### 决策（用户确认 4 项）
- DB 字段 `isAnnualPlan` 保留不动（UI 层文案重命名，零 migration）
- 新增 `CourseSku.isRenewalPlan` 字段（与 isAnnualPlan 平行，不互斥）
- 删除 `DiscountPolicyTier` 子表（prod 0 行确认安全）
- 同 SKU 可同时勾招新优惠 + 续费优惠两个标记

### 实施清单
- [x] B1 Schema + Migration `20260517200000_renewal_plan_sku_and_drop_tiers`（DO $$ 守卫 + DROP TABLE + ADD COLUMN）
- [x] B2 Service / 价格引擎：discount-policy.service 删 tier 相关；order-price-helpers scope 过滤扩 1/2；type=3 合并到 type=1 单值路径
- [x] B3 Zod / 类型：删 discountPolicyTierSchema；schemas/course 加 isRenewalPlan；settings-types 删 DiscountPolicyTierRow
- [x] B4 UI：discount-policy-form-dialog 删续费阶梯动态行 + scope 下拉加 2 选项；sku-form-sheet 加「标记为续费优惠 SKU」Checkbox
- [x] A 文案统一：全仓 grep「年报」14+ 处改为「招新优惠」（保留 isAnnualPlan 字段名注释提示）
- [x] C 验证：dev verify 脚本 5/5 全绿（DB schema + API 双标记 SKU 落库 + 续费政策创建）+ tsc 0 错 + db:check-drift 一致
- [x] D Prod 部署：./deploy.sh prod ssh-deploy 成功 + ssh 验证 isRenewalPlan 列 + tier 表删除 + migration 登记 + Playwright smoke 4/4 全绿（含旧文案「仅年报」消失）

### 文件改动（27 个）
**Schema + Migration**：prisma/schema.prisma + prisma/migrations/20260517200000_renewal_plan_sku_and_drop_tiers/migration.sql
**Service**：discount-policy / order-price-helpers / order-price-builders / order-price / order-query / discount-eligibility / course-spu
**Schemas**：course / discount-policy / order
**Routes**：admin/backfill-sku-annual-plan + admin/backfill-discount-policy-applyto（仅注释）
**UI**：discount-policy-form-dialog / discount-policies-tab / sku-form-sheet / settings-types
**Order Create**：page / use-create-order / use-order-items / discount-policy-card / types / order-detail-types / resubmit-dialog
**Tests + Seed**：tests/e2e/discount-policy-order.spec / scripts/seed-discount-policies
**Verify**：scripts/verify-renewal-plan-sku-dev.mjs + scripts/verify-renewal-plan-sku-prod.mjs

### 设计决策亮点
- **字段名 vs UI 文案解耦**：用户看到的是「招新优惠/续费优惠」，开发看到 isAnnualPlan/isRenewalPlan；下拉文案保留字段名提示（如「仅招新优惠 SKU（按 SKU isAnnualPlan 判定）」）让管理员能看出判定依据
- **type=3 合并到 type=1 价格路径**：续费优惠和招新固定减免本质都是「单值减免」，复用同一 applyAmountAcrossEligibleItems 路径，删 pickRenewTier helper
- **不互斥的 SKU 双标记**：业务场景上 SKU 可能既卖招新也卖续费（如「30 课时春秋班」既可作新生招新也可作老生续费），同一 SKU 两个标记独立工作，命中靠 Order.businessType + DiscountPolicy.scope 双重过滤

### Prod 状态
- migration 已落库 prod
- 7 条招新政策不变（businessType='new'）
- 1 条 isAnnualPlan=true SKU 保留
- 0 条 isRenewalPlan SKU（待管理员手动勾选）
- 0 条 type=3 续费政策（待管理员新建续费优惠政策）

### 管理员需操作（手动）
1. 课程管理 → 找候选续费 SKU → 勾「标记为续费优惠 SKU」
2. 系统设置 → 优惠政策 → 切「续费政策」Tab → 新增续费优惠 + 配 valueA/valueB

## Phase 2 报表系统待启动项（2026-05-18 暂未启动）

### 邮件订阅（依赖外部）
- **状态**：暂不启动，需用户先确认 SMTP 服务商
- **候选**：腾讯企业邮 / 阿里云邮件推送 / 自建 Postfix / SendGrid（CN 访问慢）
- **工程量**：1-2 天（SMTP env + nodemailer + PDF 附件 + 订阅表 CRUD）
- **依赖**：用户提供 SMTP host/port/user/pass + 验证发件邮箱
- **前置 TODO**：用户决定服务商后，本会话外补充：
  1. 在 .env.production 加 `# SMTP_HOST=` `# SMTP_PORT=` `# SMTP_USER=` 注释模板
  2. 申请发件邮箱 + 添加 SPF/DKIM/DMARC DNS 记录（防进垃圾箱）
  3. 申请发件白名单（公司域名 noreply@yourdomain）
- **替代方案**（已实现）：站内消息红点（P2.1）+ PDF 手动下载（W6）已覆盖核心场景

---

## BullMQ Cron 治理迁移（2026-05-18 启动）

### 背景
- 现有 9 个 cron 任务用 `src/lib/cron/index.ts` 自实现的 setInterval 包装，分散在 `weekly/monthly/yearly-report-notification.ts` 等 9 个文件，无单一文档真理源，无可观测性，无手动触发能力，dev 默认不跑，5 个时间表型任务用「1h 自检 + 窗口判定」劣化模拟 cron 表达式。
- 用户决策：**方案 C** — BullMQ + Redis + Bull Board，**一次性全量迁移**，Redis 专用容器（与未来业务缓存 Redis 物理隔离），Redis 必须密码保护，Bull Board UI 仅 super_admin 可见。
- 用户硬要求：**这次必须把 cron 维护文档一并生成**，且每次修改 cron 必须同步更新文档（写进铁律 20）。

### 设计决策（已用户确认）
1. Redis 容器：`redis-claude`，dev 端口 26379 / prod 端口 26380，Redis 7-alpine + requirepass + AOF + Volume + 仅内网
2. UI：Bull Board 嵌入 `/admin/jobs`，复用 NextAuth + RBAC，仅 super_admin
3. 迁移节奏：一次性全部迁移（用户选择）
4. dev 默认启动 cron（避免 lessons #166 prod-only bug）
5. 文档同步：`catalog.ts` ↔ `docs/cron-catalog.md` 一致校验 lint，挂 prebuild hook

### 实施清单
- [x] T1 起草 `docs/cron-catalog.md` 单一文档真理源（含 9 任务清单 + 操作手册 + 多实例保证 + 旧↔新对照表 + 变更日志）
- [ ] T2 本节（todo.md 计划落地）
- [ ] T3 `docker-compose.dev.yml` + `docker-compose.prod.yml` 增加 redis-claude 服务（铁律 8 端口 + 铁律 5.3.4 零公网 + 铁律 5.3.6 Volume）
- [ ] T4 npm install bullmq + ioredis + @bull-board/api + @bull-board/nextjs + @bull-board/ui
- [ ] T5 写 `src/lib/jobs/{redis,queue,worker,scheduler,catalog}.ts` 骨架（catalog 类型强约束）
- [ ] T6 写 `scripts/check-cron-catalog-sync.mjs` + `package.json` 加 `prebuild` hook
- [ ] T7 迁移 9 任务到 `src/lib/jobs/definitions/`：
  - [ ] T7.1 outbox-worker → 队列驱动 Worker（保留 DB FOR UPDATE SKIP LOCKED 兜底）
  - [ ] T7.2 release-pending → RepeatJob `*/1 * * * *`
  - [ ] T7.3 expire-payments → RepeatJob `*/10 * * * *`
  - [ ] T7.4 daily-metrics → RepeatJob `0 1 * * *` Asia/Shanghai
  - [ ] T7.5 report-snapshot → RepeatJob `0 1 * * *` Asia/Shanghai
  - [ ] T7.6 抽 `runReportNotification(period)` helper，统一 weekly/monthly/yearly
  - [ ] T7.7 weekly → `0 9 * * 1` Asia/Shanghai
  - [ ] T7.8 monthly → `0 9 1 * *` Asia/Shanghai
  - [ ] T7.9 yearly → `0 10 1 1 *` Asia/Shanghai
  - [ ] T7.10 删 `src/lib/cron/shanghai-time.ts`（cron 表达式自带 tz）
- [ ] T8 `/admin/jobs` Bull Board 嵌入页 + super_admin 鉴权
- [ ] T9 删 `src/lib/cron/` 整个旧目录 + 删 ENABLE_CRON 环境变量 + 改 instrumentation.ts 调用新入口
- [ ] T10 更新 CLAUDE.md + MEMORY.md + INSTRUCTIONS.md 加**铁律 20**（cron 改动必须同步 catalog + docs）；lessons.md 加迁移经验沉淀
- [ ] T11 dev 验证：BullMQ 手动触发 9 任务全过 + Playwright `/admin/jobs` super_admin 准入 + 单任务手动重跑成功
- [ ] T12 prod ssh-deploy + Playwright prod 验证（仅只读，铁律 12）

### 风险与回滚
| 风险 | 缓解 |
|---|---|
| BullMQ Asia/Shanghai 时区历史 bug | 锁定 BullMQ ≥5.x + dev 跨日验证 + prod Playwright 验证一次次日凌晨触发 |
| 一次性迁移失败影响多个任务 | 保留 git revert 一键回滚；prod 部署前 dev 验证 ≥48h 跑通若干个周期 |
| Redis 容器挂导致全部 cron 停 | AOF + restart:unless-stopped + healthcheck；告警停留日志级（不接入 Sentry） |
| outbox 切换期事件重复消费 | 旧 setInterval 容器一次性切换到新 worker（一次性迁移决策），单容器无并发；BullMQ 内置 jobId 去重 |

### Done Criteria（验收标准）
- [ ] dev 环境 `npm run build` 通过且 prebuild lint 校验 catalog ↔ docs 一致
- [ ] dev 环境 `/admin/jobs` 可见 9 个队列，每个手动触发成功
- [ ] dev 环境观察 ≥24h，repeat job 按 cron 表达式精准触发，DB 副作用与旧版一致
- [ ] prod 部署后 Playwright 验证 `/admin/jobs` 可登录 + outbox-worker 持续消费 + 至少 1 个 RepeatJob 在 Bull Board UI 上显示「next run at」正确
- [ ] 铁律 20 入 MEMORY.md，docs/cron-catalog.md 变更日志追加初版条目
- [ ] 旧 `src/lib/cron/` 目录已删，全仓 grep 无残留引用

---

## 首页角色驱动改造（2026-05-18 立项 — Phase 1 完成，待用户批准进 Phase 2）

### 背景
当前 `src/app/(dashboard)/page.tsx` 对所有 PC 角色一视同仁，仅 2 张 card（待安排补课 + 站内消息），第一屏空白率 >80%。小程序端 lessons #154 已做"角色驱动工作台"，PC 端落后。

### 用户决策（2026-05-18 AskUserQuestion 已确认）
1. **实施方案：方案 B 多路由独立**（每角色一个独立 page.tsx，不复用 widget switch）
2. **首批角色全覆盖**：finance / sales / teacher / campus_admin / super_admin（receptionist 第二批）
3. **图表库**：recharts（项目已有依赖）
4. **数据接口**：新增 `/api/home/summary?role=xxx` 聚合端点 + 服务端 30s 微缓存

### 路由设计
- 入口 `/` (现有 page.tsx) 改造为**客户端 redirect 分流器**：按 `roles[0]` 跳转到对应子路由
  - `super_admin` → `/home/admin`
  - `campus_admin` → `/home/campus`
  - `finance` → `/home/finance`
  - `sales` → `/home/sales`
  - `teacher` → `/home/teacher`
  - `receptionist` → `/home/reception`（M5 兜底）
  - 多角色：按 `roles[0]` 取首角色，URL 上挂 `?role=xxx` 可手动切换视角（管理层可看销售视角）
- 侧边栏「首页」链接保持 `/`，进入后自动 redirect（保留可分享/可收藏的子路由 URL）

### 后端聚合端点
- `GET /api/home/summary?role={admin|campus|finance|sales|teacher|reception}`
- 文件：`src/app/api/home/summary/route.ts`
- 服务层：`src/services/home-summary.service.ts`（按 role 分发到 6 个 collector）
- 缓存：服务端 30s 微缓存（unstable_cache 按 `userId+role+campusId` 维度）
- 行级过滤：每个 collector 内部 `getDataScope(ctx)` 兜底，避免越权
- 返回结构：`{ success, data: { widgets: {[key]: payload}, meta: { generatedAt } } }`

### Widget 库（共享原子组件）
- `src/components/home/widgets/` 新建目录
  - `kpi-card.tsx` — 单个 KPI（数字 + 趋势百分比 + 副标题）
  - `donut-progress.tsx` — recharts 环形进度（销售业绩达成率）
  - `trend-line.tsx` — recharts 趋势线（最近 7/30 天）
  - `bar-comparison.tsx` — recharts 柱状对比（跨校区/角色）
  - `pie-distribution.tsx` — recharts 饼图（三方支付分布）
  - `todo-card.tsx` — 待办计数 + CTA 按钮（财务待办四件套）
  - `action-grid.tsx` — 快捷入口按钮宫格（前台）
  - `today-schedule.tsx` — 今日课表时间轴（教师/校管）
  - `data-list.tsx` — 紧凑数据列表（待跟进线索/未批作业）

### 各角色 page.tsx 内容

#### 🟣 `/home/admin`（super_admin）
- 顶部欢迎区 + 今日全公司快报
- KpiCard ×4：本月营收 / 在校学员 / 本月新签 / 本月退费
- BarComparison：各校区在校人数 + 本月营收（横向柱状）
- 异常监控带（5 个 TodoCard 横排）：对账异常 / 退款待审 / 调度任务失败 / Cron 失败 / 死锁工单
- TrendLine：最近 7 天订单数 + 新增线索（双线）

#### 🟢 `/home/campus`（campus_admin）
- 欢迎区 + 本校区今日快报
- KpiCard ×4：在校学员 / 本月新签 / 本月营收 / 本周到课率
- TodaySchedule：今日校区课表（节数 + 教师出勤）
- TodoCard ×3：待派班学生 / 待安排补课 / 待审批申请
- DataList：学员预警（连续缺勤 ≥2 / 课时余额 ≤2）

#### 🟡 `/home/finance`（finance）
- TodoCard ×4 置顶：凭证待审 / 对账异常 / 退款审批 / 按期退审批
- KpiCard ×4：本月入账 / 在途资金 / 本月退款 / 净流入
- PieDistribution：三方支付占比（offline/wechat/alipay）
- DataList：死锁告警（审批拒退死锁 + 对账丢账）

#### 🔵 `/home/sales`（sales）
- DonutProgress 顶部：本月签单进度（已签 / 目标 / 达成率）
- KpiCard ×3：本月签单数 / 本月签单金额 / 本月新增学员
- DataList ×4 (Tab 切换)：待跟进 / 今日要联系 / 本周到期 / 已签约
- DataList：续费提醒（距上次签约 90 天内 + 课时即将耗尽）
- ActionGrid：新增线索 / 新增学员 / 新增订单 / 校英查询

#### 🟠 `/home/teacher`（teacher）
- TodaySchedule：今日课表时间轴（点击进入点名）
- TodoCard ×2：未批作业 N / 学员请假 N
- KpiCard ×2：本周到课率 / 本月已上课时
- DataList：本周课表预览
- DataList：学员动态（缺勤预警）

#### 🟤 `/home/reception`（receptionist，M5 兜底）
- ActionGrid 大按钮：新增线索 / 新增学员 / 新增订单 / 补课登记
- TodaySchedule：今日校区课表（接待家长查询）
- ActionCard：校英 SchoolIn 入口

### 实施 Milestone
- [ ] **M1 基础设施**（路由分流 + summary 端点骨架 + widget 库 9 个原子组件）
  - [ ] 改造 `src/app/(dashboard)/page.tsx` 为 redirect 分流器（保留旧布局作为 fallback）
  - [ ] 新建 `src/app/(dashboard)/home/{admin,campus,finance,sales,teacher,reception}/page.tsx` 骨架（占位空 layout）
  - [ ] 写 `src/services/home-summary.service.ts` 6 个 collector 骨架
  - [ ] 写 `src/app/api/home/summary/route.ts` 路由 + 30s 缓存
  - [ ] 写 `src/components/home/widgets/` 9 个原子组件（用 mock 数据 demo）
  - [ ] 侧边栏「首页」徽标支持按角色显示不同数字（如财务看待审凭证数）

- [ ] **M2 finance 首页**（优先级最高，业务最复杂）
  - [ ] collector 实现：凭证待审 / 对账异常 / 退款审批 / 按期退审批 / 本月资金 / 三方支付分布 / 死锁告警
  - [ ] page.tsx 拼装 + recharts 饼图
  - [ ] dev verify 脚本：4 件套数字与现有 finance 页一致

- [ ] **M3 sales 首页**
  - [ ] collector 实现：本月业绩（按 createdByUserId 过滤）/ 线索分桶 / 续费提醒 / 学员动态
  - [ ] page.tsx 拼装 + recharts 环形进度
  - [ ] 月目标先用 SystemConfig 默认值（如 50000 元 / 销售），后期支持人均配置
  - [ ] dev verify 脚本：业绩数字与现有 reports/sales 一致

- [ ] **M4 teacher 首页**
  - [ ] collector 实现：今日课表（按 teachers.userId 过滤）/ 未批作业 / 本周到课率 / 学员预警
  - [ ] page.tsx 拼装 + 时间轴 widget
  - [ ] dev verify 脚本：课表数与现有 classes 页一致

- [ ] **M5 campus_admin + super_admin 首页**
  - [ ] collector 实现：跨校区 KPI / 异常监控 / 趋势数据
  - [ ] page.tsx 拼装 + recharts 柱状图 + 趋势线
  - [ ] super_admin 默认看全公司，可下钻；campus_admin 锁本校区
  - [ ] dev verify 脚本：异常计数与 /admin/jobs 一致

- [ ] **M6 收尾**
  - [ ] receptionist 兜底首页（最简版，复用 ActionGrid + TodaySchedule）
  - [ ] use-tab-store.ts ROUTE_TITLES 补 `/home/*` 6 个路径文案
  - [ ] 删旧 `(dashboard)/page.tsx` 中冗余 KPI 代码（保留 redirect 逻辑）
  - [ ] prod ssh-deploy + Playwright 多角色验证（先 finance/sales/teacher 三件套）

### 风险与缓解
| 风险 | 缓解 |
|---|---|
| 多路由 6 个 page 重复代码 | widget 库充分复用 + collector 集中到 home-summary.service.ts |
| 聚合端点 N+1 查询拖慢首屏 | 服务端 30s 微缓存 + 单 collector 内 Promise.all 并发 + Prisma include 而非二次查询 |
| 角色识别错误（多角色用户） | 按 `roles[0]` 取首角色 + URL `?role=xxx` 手动覆盖 + 角色与权限双重校验 |
| recharts 首屏阻塞 | `next/dynamic` 懒加载图表组件（SSR off）|
| 旧 `/` 路由收藏链接失效 | 保留 `/` 作为 redirect 入口，URL 自动跳子路由 |
| 行级过滤遗漏（lessons #138） | 每个 collector 强制 `getDataScope(ctx)` + 单元测试覆盖 sales/teacher 视角 |

### Done Criteria
- [ ] dev `npm run build` + tsc 0 错
- [ ] 6 个角色登录后首页内容 ≥80% 是该角色当前业务关心的（用户主观验收）
- [ ] `/api/home/summary` 单次响应 <500ms（30s 缓存命中 <50ms）
- [ ] Playwright 多角色 dev 全绿（finance/sales/teacher 三件套优先）
- [ ] prod ssh-deploy 后 Playwright 只读验证 5 角色首屏渲染完整
- [ ] lessons.md 沉淀本次「角色驱动多路由 + widget 库」工程模式

### 待用户最终批准
✋ **请用户回复「开始 M1」或「开始 Phase 2」后再动业务代码。** 当前仅完成规划文档，未触碰任何源文件。

---

## ✅ 首页改造交付完成（2026-05-19）

### Milestone 进度
- [x] **M1 基础设施** — widget 库 7 组件 + summary 端点骨架 + 6 路由 + redirect 分流器 + sidebar/tab-store 适配 + dev 13/13 验证
- [x] **M2 finance** — 4 件套 + 资金看板 + 三方支付分布 + 死锁告警，dev 10/10 验证
- [x] **M3 sales** — 业绩进度 + 线索分桶 + 续费提醒 + 学员动态，跨校区聚合，dev 7/7 验证（lessons #172 沉淀的修复）
- [x] **M4 teacher** — 今日课表 + 未批作业 + 到课率 + 缺勤预警，dev 9/9 验证
- [x] **M5 admin + campus** — 全公司 KPI + 跨校区对比 + 7 天趋势 + 异常监控 + BullMQ failed 聚合，dev 9/9 验证
- [x] **M6 reception 兜底 + prod 部署** — 校区课表 + 快捷入口；prod 10/10 验证

### 后期增强 ABC（2026-05-19）
- [x] **A 跨校区对比 raw SQL groupBy** — 一个 LEFT JOIN + 子查询 GROUP BY 替代 52 校区 × 2 queries；cold 响应 **50ms（40× 提速）**
- [x] **B 学员预警增强** — raw SQL HAVING「近 14 天累计缺勤 ≥2」+「课时余额 ≤2」（ClassHour.periodRemains sum）；campus + teacher 视角共享 helper
- [x] **C SystemConfig 销售月目标** — 三级 fallback（用户 > 默认 > ¥50,000）+ admin API `/api/admin/system-configs/sales-month-target`
- [x] **ABC dev 7/7 + prod 10/10 综合验证** + 部署 prod

### 验证汇总
- dev：56 + 7 = 63 项绿
- prod：10 + 10 = 20 项绿
- **总计 83 项全绿**

### lessons.md 沉淀
- **lessons #171** — useState 在 conditional types 泛型下 narrowing 失败的标准解法（unknown 中介）
- **lessons #172** — 销售跨校区聚合：行级过滤不能盲目复用「同 campusId」规则
- **lessons #173** — SystemConfig 三级 fallback 模式 + raw SQL groupBy 替代 N×M queries 是首页/看板的双标配

### 未做（保留为后期 backlog）
- C 的 settings 页 UI 入口（当前需走 API/SQL 配置；工程量 ~50 行）
- reception「本日到访学员」（待 Visit 表数据完善）
- 月目标按校区维度配置（当前仅支持用户级 + 全局默认）


---

## [2026-05-19] 全局搜索 v2 改造（Phase 2 — 方案 C 彻底改造）

### 背景与现状诊断
header 搜索框输入"测试"报「搜索服务异常，请稍后重试」（截图 prod admin 视角）。

**前置发现**：搜索 80% 实现已存在，是典型 lessons #141/#155 半成品反模式：
- ✅ UI 组件 `global-search.tsx`（防抖+下拉+导航完整）
- ✅ API `/api/search` + `/api/search/sync`
- ✅ Service `search-{query,sync}.service.ts`
- ✅ Meilisearch 容器 dev:20700 healthy / prod:21700（部署但索引可能从未初始化）
- ✅ 角色矩阵 + 校区过滤 + sales 行级（salesUserId）
- ❌ **prod 索引可能从未跑过 `/api/search/sync`**（待 ssh/admin API 验证）
- ❌ **业务 CRUD 钩子全部未接** — `upsertStudentDoc/upsertLeadDoc` 写好但 student/lead/order service 一处没调
- ❌ 无定期 cron 兜底重建（BullMQ 体系就绪但 search-sync 没注册）
- ❌ 搜索范围窄（仅 3 类）：班级/教师/合同/退款/对账/政策/SKU 全搜不到
- ❌ 缺 Cmd+K 快捷键、搜索历史、无结果上报

### 用户决策（2026-05-19）
- 范围：**方案 C 彻底改造**（10 类索引）
- UI：**Cmd+K 命令面板**（保留 header 入口作触发器）
- 增量同步：**所有方案都接入**（fire-and-forget）

### 10 类索引设计

| # | 索引名 | 实体 | searchable | filterable | sortable | 一行卡片 |
|---|---|---|---|---|---|---|
| 1 | students | Student | name, mobile, nickname | campusId, gender | createdAt | 姓名 + 手机 + 校区 |
| 2 | leads | Lead | name, mobile | campusId, salesUserId, followUpProgress, intention | createdAt | 姓名 + 手机 + 销售 + 进度 |
| 3 | orders | Order | no, studentName | campusId, status | createdAt, payPrice | 订单号 + 学生 + 金额 + 状态 |
| 4 | **classes** | Class | name, teacherNames, courseName | campusId, season, seasonYear, status | createdAt | 班名 + 课程 + 季节 + 教师 |
| 5 | **agreements** | Agreement | no, studentName, orderNo | campusId, status | createdAt | 合同号 + 学生 + 状态 |
| 6 | **users** | User | nickname, username, mobile | campusId, roleCode, status | createdAt | 昵称 + 角色 + 校区 |
| 7 | **refunds** | Refund | no, orderNo, studentName | campusId, refundType, reviewStatus | createdAt, refundPrice | 退款单号 + 订单号 + 类型 |
| 8 | **discount_policies** | DiscountPolicy | name, code | businessType, applyTo, status | createdAt | 政策名 + 类型 + 状态 |
| 9 | **course_skus** | CourseSku | name, courseName, code | seasonality, status | createdAt, priceCents | SKU 名 + 课程 + 价格 |
| 10 | **payment_reconciliations** | Payment | orderNo, voucherNo, studentName | campusId, status, reviewStatus, payMethod | createdAt, payPrice | 支付单 + 订单号 + 状态 |

### 角色 × 10 索引可见性矩阵（v2 设计）

| 角色 | 学生 | 线索 | 订单 | 班级 | 合同 | 员工 | 退款 | 政策 | SKU | 对账 | 行级过滤 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| super_admin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | 跨校区 |
| campus_admin | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | 仅本校 |
| finance | ✓ | ✗ | ✓ | ✗ | ✓ | ✗ | ✓ | ✗ | ✓ | ✓ | 仅本校 |
| sales | ✓ | ✓ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✓ | ✗ | 本校 + 线索仅自己名下 |
| teacher | ✓ | ✗ | ✗ | ✓ | ✗ | ✗ | ✗ | ✗ | ✓ | ✗ | 本校 + 学生/班级仅 ClassStudent/ClassTeacher 命中 |
| receptionist | ✓ | ✓ | ✗ | ✓ | ✗ | ✗ | ✗ | ✗ | ✓ | ✗ | 仅本校 |

**关键修正**：teacher 角色当前学生搜索没加 ClassStudent 行级过滤（与 lessons #138 班级列表同款盲点），M2 一并修复。

### 增量同步钩子注入点（fire-and-forget）

| Service | 入口函数 | upsert/delete Doc |
|---|---|---|
| student.service | createStudent / updateStudent / softDeleteStudent | upsertStudentDoc / deleteStudentDoc |
| lead.service | createLead / updateLead / softDeleteLead / changeSales | upsertLeadDoc / deleteLeadDoc |
| order.service | createOrder / updateOrderStatus / softDeleteOrder | upsertOrderDoc / deleteOrderDoc |
| class.service | createClass / updateClass / deleteClass | upsertClassDoc / deleteClassDoc |
| agreement.service | createAgreement / updateAgreement | upsertAgreementDoc / deleteAgreementDoc |
| user.service | createUser / updateUser / disableUser | upsertUserDoc / deleteUserDoc |
| refund.service | createRefund / approveRefund / rejectRefund | upsertRefundDoc |
| discount-policy.service | createPolicy / updatePolicy / deletePolicy | upsertDiscountPolicyDoc |
| course-sku.service | createSku / updateSku / deleteSku | upsertCourseSkuDoc |
| payment.service | createPayment / reviewPayment / markAnomaly | upsertPaymentDoc |

**实现要点**：
- 所有 hook 用 `void upsertXxxDoc(id).catch((e) => console.error('[search] sync failed', e))` 形态，不阻塞业务事务
- BullMQ `daily-search-reindex` 任务每日 03:00 跑 `/api/search/sync` 兜底数据漂移
- 任务删除走 softDelete 时也调 deleteDoc，避免索引残留

### M1 任务清单（基础修复，约 4-6h）✅ 2026-05-19 完成
- [x] M1.1 通过 admin API 在 prod 触发首次 `/api/search/sync`，验证 3 索引就绪（也可走 `/admin/jobs` UI 增加按钮）
- [x] M1.2 在 student.service create/update/softDelete 3 入口接 upsertStudentDoc（fire-and-forget）
- [x] M1.3 在 lead.service create/update/softDelete/changeSales 4 入口接 upsertLeadDoc
- [x] M1.4 search-query.service 暴露 upsertOrderDoc / deleteOrderDoc / deleteStudentDoc / deleteLeadDoc 4 个函数
- [x] M1.5 在 order.service create/updateStatus/softDelete 3 入口接 upsertOrderDoc
- [x] M1.6 新增 BullMQ 任务 `daily-search-reindex`（cron `0 3 * * *`）+ 同步 catalog.ts + docs/cron-catalog.md（铁律 20）
- [x] M1.7 `scripts/verify-search-incremental-dev.mjs`：创建学生→搜得到、改名→搜新名、softDelete→搜不到（5 项绿）
- [x] M1.8 prod 部署 + 跑全量 sync + 浏览器 admin 实测「测试」关键词命中

### M2 任务清单（扩展 6 类，约 1 天）✅ 2026-05-19 完成
- [x] M2.1 schema/service 新增 classes/agreements/users 3 索引的 sync + query 逻辑
- [x] M2.2 ROLE_SEARCH_SCOPE 扩到 6 类映射 + teacher ClassStudent 行级过滤（修 lessons #138 同款盲点）
- [x] M2.3 在 class/agreement/user service 3 套写入入口接 upsertXxxDoc
- [x] M2.4 `verify-search-extended-dev.mjs` 跑 6 角色 × 6 类可见性矩阵
- [x] M2.5 prod 部署 + 验证

### M3 任务清单（扩展至 10 类，约半天）✅ 2026-05-19 完成
- [x] M3.1 新增 refunds/discount_policies/course_skus/payment_reconciliations 4 索引
- [x] M3.2 ROLE_SEARCH_SCOPE 扩到 10 类 + 接相关 service hook
- [x] M3.3 verify 矩阵补全 10 类（`verify-search-10indexes-dev.mjs`）
- [x] M3.4 prod 部署 + 验证

### M4 任务清单（Cmd+K UI，约 1 天）✅ 2026-05-19 完成
- [x] M4.1 `pnpm add cmdk` + shadcn/ui CommandDialog 模板适配
- [x] M4.2 新建 `CommandPalette` 组件：Cmd+K/Ctrl+K 全局快捷键 + Dialog
- [x] M4.3 结果按 10 类分组（图标+徽标+计数+前 5 条），键盘 ↑↓ 导航 + Enter 跳转 + Esc 关闭
- [x] ~~M4.4 输入空时显示"最近访问"（复用 use-tab-store 历史）+ "常用入口"快捷链接~~ — M5 改为 localStorage 搜索历史替代
- [x] M4.5 header GlobalSearch 改为只读触发器（点击/Cmd+K 都开面板）
- [x] M4.6 加载/错误/无结果 3 态完整设计
- [x] M4.7 移动端兜底（窄屏触发器变图标按钮）

### M5 任务清单（收尾，约半天）✅ 2026-05-19 完成
- [x] M5.1 搜索历史 localStorage 持久化（max **5** + 去重 + 最近优先；`ems_search_history_v1`）
- [x] M5.2 新建 SearchAuditLog 表 + migration + fire-and-forget 写入（路由层注入 ip/UA/duration，service 保持纯）
- [x] ~~M5.3 `/admin/jobs` 加「立即重建搜索索引」按钮~~ — 已被 daily 任务 + POST /api/admin/search/init 替代，不再单独做 UI 按钮
- [x] M5.4 dev Playwright `verify-search-history-dev.mjs` 31/31 全绿 + prod `verify-search-prod.mjs` 15/15 全绿
- [x] M5.5 lessons.md #174-#177 沉淀（localStorage 判定边界 / 审计 fire-and-forget 路由层 / ssh 三层引号 base64 兜底 / prod fixture 调研）
- [x] M5.6 M1-M5 整体 ssh-deploy 到 prod；migration 已 apply；POST /api/admin/search/init 索引重建成功

### 部署节奏
- M1 完成立即 prod 部署（解决 P0 搜索异常）
- M2/M3 可批量部署（一次或两次）
- M4 单独部署（UI 变化，需要回归测试）
- M5 收尾 + 文档

### 风险
- Meilisearch 容器占内存（prod 已部署 5+ 天 healthy，新增 7 索引仍在合理范围）
- 增量同步 fire-and-forget 失败时数据漂移：靠 daily 全量重建兜底
- 跨索引搜索 6 个 Promise.all → 8/10 个，p95 响应可能升至 300ms，加客户端 debounce 300ms 兜底

---

## [2026-05-20] M6 合规审查：多校区 + sales 行级 + receptionist 适配

### 背景
M5 收尾后由 Explore 子代理盘点全仓得到的 P0/P1 清单（详见 commit message）。receptionist 权限定义与代码 100% 对齐（不动），重点是堵 sales 越权 + 修多校区聚合默认丢失 + 6 个 list route 缺 campus 守卫。

### 用户决策（2026-05-20 AskUserQuestion 已确认）
- 范围：**方案 B 完整修复**（P0 + P1 + P2 一次性）
- 节奏：M6-A → M6-B → M6-C → M6-D 串联，最后一次性 ssh-deploy

### 实施清单
- [x] **M6-A 合同 service 加 ctx 守卫（P0）** — agreement.service.ts 加 `AgreementScope { campusIds, sellerId, isSuperAdmin }` + `AgreementAccessDeniedError`；route 层 buildAgreementScope helper。验证 13/13 ✅
- [x] **M6-B home-summary 多校区聚合（P1）** — 入口改 `resolveCampusFilterMulti`，6 collector 全部接 `campusIds: string[] | null`，14 处 where 改 `IN (...)`；缓存 key 用排序后 ids 数组。验证 15/15 ✅（聚合 = 单值之和一致性校验通过）
- [x] **M6-C 6 个 list route 加 campus 越权守卫（P0）** — leads/coupons/classrooms/promotion-codes/campus-qr-codes/students 全部接 `resolveCampusFilter(ctx, ...)` + catch CampusForbiddenError → 403。验证 13/13 ✅（越权 6/6 + 合法 7/7）
- [x] **M6-D 文档收尾** — data-scope.ts 注释补 receptionist 行为 + sellerId 字段说明；role-permission-matrix.md 变更日志加 M6 行；lessons #178 + #179 沉淀
- [x] **M6 ssh-deploy + prod 验证** — `scripts/verify-m6-prod.mjs` 13/13 全绿（合同 list 48 条 + 创建并清理 + 跨校区对比 4 校区 + 单校区对比 + 6 个 list route 合法路径 + search_audit_logs 健康）。dev 41/41 + prod 13/13 = **54/54 全绿**

### 验证脚本
- `scripts/verify-agreement-rbac-dev.mjs` 13/13
- `scripts/verify-home-multi-campus-dev.mjs` 15/15
- `scripts/verify-campus-guard-dev.mjs` 13/13
- 合计 **dev 41/41 全绿**

### 部署节奏
M6-A/B/C/D 整体一次性 ssh-deploy（与 M5 同款节奏，避免分批引入回归）。

### 风险
- 合同越权守卫严格化后，sales 测试场景需要 `seller=自己` 的订单作 fixture，否则 createAgreement 直接 403（dev 已建测试订单）
- home-summary 缓存 key 改了，部署后旧缓存会失效一次，没有正确性影响
- 6 个 list route 加越权守卫后，前端如果传错 campusId 会 403 报错 → toast 提示明确「无权访问该校区数据」即可

---

## M2.6 方案 C — 全仓 RLS + deny-by-default（详细计划见 tasks/plan_m26_rls.md）

> 用户 2026-05-26 选定方案 C（全仓 RLS + deny-by-default）。DB 层 RLS 作为 M2.5 应用层 where 注入之上的第二道强制隔离。

- [x] **阶段 0 — 机制 spike（dev）**：`dev-test-rls-mechanism` 15/15 全绿。go（带设计约束）。实证 `$extends` hook 在交互事务内偷连接破坏原子性（lessons #195）→ 阶段顺序改为「先收敛事务再挂 extension」。commit 150bafb。
- [x] **阶段 1 — 上下文管线 + runScopedTx + 工厂（只建不挂）+ Codex 第 10/11 轮修复 + ALS bundle 污染修复**：commit 3071ccd + 旁路修复 b7e2292 + 守卫/build 修复 commit。
  - `prisma-rls-context.ts`（ALS + getRlsContext/runWithRlsContext/runWithRlsBypass/runScopedTx/withScopedTxGuard/withRlsInjection 工厂）+ `prisma-rls.ts` 钩子 + with-auth/mini-auth 接入 + 受限多-org fail-closed 断言。
  - **第 10 轮旁路修复**：拆 `prisma-base.ts:prismaTxBase`（无 hook，runScopedTx 用，叶子打破环）/ `prisma`（查询单例）；**删 suppressAutoInject**。
  - **第 11 轮原子性逃逸守卫**：ALS 加 `inScopedTx` + `prisma` 挂 `withScopedTxGuard` → runScopedTx 内误用全局 prisma.xx **抛错**（fail-loud），同时堵旁路+跨连接逃逸。
  - **ALS bundle 污染修复**：prisma 挂 ALS-extension 使 async_hooks 渗入 edge（middleware→instrumentation→jobs）+ client（schoolin/audit page import 运行时常量）编译。修：裸 async_hooks + next.config edge `fallback.async_hooks=false` + 抽 `@/lib/schoolin-audit.ts` 纯模块。**dev docker 报 qiniu / host 报 async_hooks 同根因，以 host native build 为准（铁律 15）**。
  - dev `dev-test-rls-phase1` 15/15（A 管线 / B runScopedTx / C 工厂 + C4/C5 守卫抛错）+ 本地 build ✓ 222/222 + prod smoke 3/3 + schoolin/audit prod 200。
  - flag-off 零行为变化已 prod 验证。lessons #196 沉淀（双客户端拆分消灭旁路 + 守卫 fail-loud 堵逃逸 + ALS→client/edge bundle 污染：阶段 2.5 必复现已前置解决）。
- [x] **阶段 2 — 交互事务收敛到 runScopedTx ✅ 全部 scoped 子批完成**（2A 资金 29 / 2B 教务 11 / 2C 线索学生 8 / 2D 作业商品其他 12 / 2E 转期 3 = **63 处**请求路径单 org 交互事务收敛；跨 org/数组/admin 一次性迁移事务归阶段 3 bypass）。
  - [x] **2A 资金 — 29 处 ✅ prod 已上线（commit 56b0ec5）**：finance-payment(14)/finance-refund(9)/order-crud(2)/order-approval(2)/order-query(2)。deposit 无独立事务。
    - 动手前审计：事务体零残留 `prisma.xx`，内部 DB helper 全接收 tx（号码生成/计算/断言/支付 SDK 纯函数）→ 守卫不误触发。
    - 验证：tsc 0 错 + 本地 build 222/222 + `verify-rls-phase1-dev` 15/15 回归 + `verify-partial-transfer-dev` 全绿 + `verify-m2-5-batch2-orders-dev` 28/28（createOrder/approve/reject/cancel/delete/resubmit + 原子性 Case21-23）+ prod smoke 3/3 + prod `/api/orders` 401（模块正常加载）。flag-off 行为不变、守卫无误触发。
    - **Codex 第 12 轮（无鉴权回调/cron 包 bypass，commit 491083c）**：支付宝/微信 notify 路由 + expire-payments cron 这三个无 ALS 上下文入口触达 2A 的 runScopedTx，RLS 开启会 fail-closed 抛错。修：显式包 `runWithRlsBypass`（flag-off no-op）。release-pending 数组事务非 runScopedTx 不抛错留阶段 3。dev 新增 B7 正向对照、16/16 + prod smoke 3/3 + notify 路由 prod 验签 gate 生效。lessons #197。
  - [x] **2B 教务 — 11 处 ✅ prod 已上线（commit fbbca05）**：schedule-attendance(3)/class(4)/class-hour-adjust(2)/remedial(1)/schedule-homework(1)。reviewAdjust/batchAttendance/modifyAttendance 三处事务体内 fire-and-forget 通知（helper 用全局 prisma）移到 runScopedTx 体外（事务内收集 ID→commit 后 void 调用），其余 8 处纯净机械替换。验证：tsc 0 + build + dev rls-phase1 16/16 + batch4a 45/45 + batch4b 38/38 + 零守卫误触发 + prod smoke 4/4 + schedule-count 3/3。lessons #198。
  - [x] **2C 线索学生 — 8 处 ✅ prod 已上线**：follow-up(1)/lead(2)/student(5)。全是纯净机械替换（fireSearchSync 本就在 tx 体外、无 fire-and-forget 通知、事务体零全局 prisma）。WITH CHECK 审计：事务内创建的 org 表只有 students/leads（与 Class 共用 campusId 派生 case），其余 student_details/follow_ups/student_campus_transfers 无 org 列无 policy。franchise-agreement(terminateFranchiseAgreement) 明确排除→归阶段 3 bypass（HQ 跨域管理操作，操作 organizations/raw SQL FOR UPDATE/无 policy 表）。验证：tsc 0 + build + dev rls-phase1 **18/18**（新增 B9 验 tx.student.create+tx.lead.create 派生注入）+ leads-audit 3 红经 git stash 对比证为预存在 + prod smoke 全绿（/api/students 200 + /api/leads 200）。lessons #200。
  - [x] **2D 作业/商品/其他 — 12 处 ✅ prod 已上线**：homework(4)/course-spu(2)/combination(1)/campus-school(1)/user(3)/order-item-periods 路由(1)。全是纯净机械替换（notify*/fireSearchSync 本就在 tx 体外、helper 吃 tx、事务体零全局 prisma）。WITH CHECK 审计：事务内创建的 org RLS 表只有 homeworks（Homework 走独有 classId→getOrgIdByClass 派生），其余 course_skus/combinations/users/order_item_periods/class_students 等全不在 12 RLS 表。收纳判据「事务内是否跨 org 操作 RLS 表」：user-transfer.executeTransfer（跨 org updateMany lead/order/schedule）+ class-levels.handleUpdate（跨 org 级联 class.updateMany）明确排除→阶段 3 bypass；period-transfer(5 处) 单 org 但复杂跨订单域→单列批 2E。验证：tsc 0 + build + dev rls-phase1 **19/19**（新增 B10 验 tx.homework.create 经 classId 派生）+ batch4b 38/38（combination 跨 org 拒绝不变）+ renewal-plan-sku 2 红经核查为预存在脚本漂移（断言不存在的 isRenewalPlan 列）+ prod smoke 全绿 + verify-2d-smoke-prod 3/3。lessons #201。
  - [x] **2E 转期 — 3 处 ✅ prod 已上线**：period-transfer 请求路径事务 transferPeriod(275)/cancelTransfer(389)/completeDowngradeTransfer(635)。helper 全吃 tx、事务体零全局 prisma、triggerAgreementPdfGenerationAsync 在体外、3 个调用方均 withAuth（ALS 齐备）。WITH CHECK 审计：事务内写 RLS 表全单 org——order.create 经 campusId 派生、refund.create 显式 org、agreement.create 经 orderId→getOrgIdByOrder 派生、其余 update 不改 org、period_transfers/order_item_periods/class_students/class_hour_ledgers 非 RLS。收纳判据「跨 org 写 RLS 表」：**reseqAllTransferredOrderItems(742)+repairOrphanPendingTransfers(786) 两处 admin 一次性跨 org 迁移明确排除→阶段 3 bypass**（已加注释；repairOrphan 经 activatePendingTransfers 跨 org 写 agreements/class_hours 必须 bypass）。验证：tsc 0 + build + dev rls-phase1 **20/20**（新增 B11 验 tx.agreement.create 经 orderId→getOrgIdByOrder 派生）+ verify-partial-transfer-dev 全绿（transferPeriod→runScopedTx 端到端）+ verify-partial-refund-transfer-dev 全绿（step⑤ 预存在脚本陈旧子串 bug 顺手修复，失败函数 previewTransfer 只读未转换）+ prod period-transfer-v2-smoke 全绿（cancelTransfer 守卫）+ prod rls-phase1 smoke 全绿。lessons #202。
- [x] **阶段 3 — 剩余裸交互/数组事务收敛 + cron/worker bypass ✅ 完成（2026-05-27，⚠️ 阶段 2.5 真正硬前提）**：
  - **(a) 13 处裸交互/数组事务全部收敛 runScopedTx**：批 3A（5 交互 + 2 数组）= user-transfer.executeTransfer（入口 route bypass，覆盖事务前 scanUserActiveDependencies 跨 org 扫）/ franchise-agreement.terminateFranchiseAgreement（入口 route bypass，HQ 跨域）/ class-levels.handlePut（tx 处 runWithRlsBypass+runScopedTx，级别改名级联全 org）/ period-transfer.reseqAllTransferredOrderItems + repairOrphanPendingTransfers（入口 route bypass 覆盖顶层 findMany）+ **数组事务 system-config.updateRenewThresholds + release-pending 改写 runScopedTx 顺序 tx.xx**（数组形态 flag-on 每 op 各偷连接破坏 batch 原子性 → 一律收敛；release-pending cron 函数体内包 runWithRlsBypass 防 fail-closed）。批 3B（6 端点）= 4 个全 org 一次性迁移 export 行 `withAuth((req,ctx)=>runWithRlsBypass(()=>handler))` 整 handler bypass + dev-test-refund-tx-helper tx 处 bypass + **dev-test-m2-5-batch4b 仅 runScopedTx 不包 bypass**（刻意受限 aCtx 断言被拒，bypass 破坏负向语义）。出口判据满足：零裸业务 prisma.$transaction。
  - **(b) cron/worker bypass**：唯一 choke point `worker.ts` 的 `await handler` 外包一次 runWithRlsBypass → 覆盖 16 job + outbox-worker + 手动触发；standalone scripts 用 superuser 直连天然绕 RLS、flag-off，无需 wrap。
  - 验证：tsc 0 + build ✓ + dev rls-phase1 **20/20**（守卫/工厂无回退）+ dev franchise-agreement-crud（terminate Case10/11）+ dev partial-refund-transfer 核心全绿。lessons #204。
- [x] **阶段 2.5 阻塞已解除 ✅**：阶段 3 完成后 `grep` 确认零裸业务事务，再启动条件满足。原过早挂载 876b5dc / 回退 4756f9f 复盘见 lessons #203。
- [x] **阶段 2.5 — 全局挂 withRlsInjection ✅ 完成（2026-05-27，阶段 3 后第二次尝试成功）**：prisma.ts 业务查询单例 `withScopedTxGuard`→`withRlsInjection(prismaTxBase)`（守卫仍首行；非事务 query rlsEnabled() 为真时按 ALS 自动注入 set_config）+ dev-test 删 C5 恢复 D 段。验证：tsc 0 + build + dev rls-phase1 **24/24**（D2「真实 prisma scope=orgA 自动注入只见 1」是分水岭，阶段1 此处=2 → 挂载后=1；D5 事务内误用真实 prisma.xx 仍被守卫抛错）+ flag-off 回归 partial-refund-transfer + orders **28/28**（原子性真删，证零行为变化）+ prod 部署（flag-off 字节等价）+ prod rls-phase1 smoke 全绿。lessons #205。
- [x] **阶段 4 — raw SQL 审计 ✅ 完成（2026-05-27）**：全仓 12 处业务 raw SQL 逐个分类，**零生产代码改动需求**（前序阶段 2/3/2.5 已铺好上下文）。机制确认 `$allOperations` hook 同样拦截 `$queryRaw/$executeRaw`（prisma-rls-context.ts:17/209 防递归注释即反证）。Category A（tx 内 raw 跑 scoped 连接）= period-transfer-helpers:345 / franchise-agreement:141 / class-hour-balance:499(tx)；Category B（请求路径 hook 自动注入，手动 orgScope 与 RLS 同源）= report-exec/report-exec-balance-sheet / home-summary(RLS 按 org 不按 campus 切，跨校区聚合不被腰斩) / schoolin(只破销售个人行级不越 org，与 RLS 一致) / franchise-dashboard(super_admin→bypass) / class-hour-balance(prisma)；cron（worker 单点 bypass）= monitor-organization-null(bypass 才看得到 NULL-org) / outbox-worker；admin 回填（super_admin→bypass）= backfill-organization-layer ×10 / dev-test-batch4a ×4(仅 dev)。新增实证 D6/D7（真实 prisma 单例发非事务 $queryRaw，scope 只见 1 / bypass 见 2，仅 dev-test 验证用例零业务改动）。验证：tsc 0 + build + dev rls-phase1 **26/26**（原 24 + D6/D7）+ prod 部署 + prod smoke 全绿。lessons #206。
- [x] **阶段 5 — prod 影子模式 🔄 已启动（2026-05-27，commit a83b6e1；14 天观察期出口 2026-06-10）**：prod `ENABLE_RLS=true`。**语义澄清非纯影子**——带 ALS 上下文的请求开闸即按 org 真过滤（hook 注入 enforce_rls → policy 第一段失效进 org 匹配），fail-open 仅兜底未注入上下文的连接。交付物：① 请求侧只读埋点【A】`[rls-shadow][ctx-missing]`（经 withAuth 但非 bypass 又无 org → __NO_ORG__ 全 0 行）+【C】`[rls-shadow][no-context]`（hook `!c` 分支：**绕过 withAuth 的无上下文路径**查 RLS 表 → fail-open 跨 org 可见，阶段6 deny 即挂；**Codex stop-time review 补**——A 只覆盖经 withAuth 路径、cron 看不到瞬时请求态，故下沉到 hook 中心点埋点）② `rls-shadow-audit` cron（每 6h）四项 DB 巡检【B】：policy/role + 注入链路端到端冒烟 + null-org 黑洞 + fail-open 兜底 ③ compose dev/prod 补 `ENABLE_RLS` 映射（**坑：app-claude environment 显式列举无 env_file，不补映射 flag 不进容器**）。验证：dev shadow 四项全绿 + phase1 **26/26** + flag-on 全链路全绿（受限注入 org 隔离 28≥8≥0，orgIds=userOrgIds∪campusOrgIds 全角色 100% 有 org）；prod 6 容器健康无 #168 env-wipe（先拉 VPS env 再加 flag 根治）+ smoke students?simple 82 + prod DB 四项巡检全绿（policy 12/12/f + null-org 0 + fail-open null + 注入冒烟真实 org 94=94 match/none=0）+ cron 注册 redis repeat job。**出口三通道连续 14 天 0 漏报**（A: grep ctx-missing 空 / C: grep no-context 空——命中须先包 runWith* / B: 无 rls_shadow_alert）→ 报告用户批准进阶段 6。即时回滚 ENABLE_RLS=false。lessons #207。
- [x] **阶段 5 收尾 — 阶段6前主动审计裸入口 ✅ prod 已上线（2026-05-27，commit e57e357）**：响应「必须死等 14 天吗」——no-context 风险面有限可枚举（route 入口），主动审计 251 route：239 经 withAuth/withMiniAuth，12 裸入口中 7 不碰 RLS 表、**5 个碰 RLS 表无上下文**（sign/[id]、sign/order、wechat/mp/callback、wechat/mini/login、parent-binduser）→ 阶段6 deny 后 0 行。**login/parent 顶层 model 非 RLS、关联 join students → 通道 C + 被动观察双盲**（实证「纯被动观察进阶段6不安全」）。mp/callback 的 student `updateMany` 在 deny 后静默更新 0 条最隐蔽。5 处统一包 `runWithRlsBypass`（语义同 cron worker；fire-and-forget 在 bypass 内发起继承上下文）。dev flag-on：sign 三端点返回数据 + 0 no-context + 四项巡检/埋点全绿；prod 部署后 5 容器 healthy + curl sign `success` + 0 no-context。**审计后阶段6 no-context 风险面主动清零，不依赖等触发**。无 server actions、middleware 不碰 prisma。lessons #208。
- [x] **阶段 6 — deny-by-default 切换 ✅ prod 已上线（2026-05-28）**：migration `20260527120000_rls_deny_by_default` 去 policy 第①段 fail-open，无上下文连接全可见→deny（主动审计已清零无上下文风险面，不必死等 14 天）。三处连带：① flag 依赖反转——deny 后 `ENABLE_RLS` 恒 true（关闭=hook 全裸跑=全挂），回滚靠灌 fail-open SQL 不靠 flag，compose 默认 `:-false`→`:-true` + `.env.development.local` 恒 true ② rls-shadow-audit 巡检④ fail-open→deny 确认 + 巡检②③基准/扫描 bypass 化（deny 后裸查 RLS 表 0 行假绿）③ hook `!c` 保留裸跑+告警（A1，仅注释）。**【重大发现】prisma 用 superuser（ems/ems_prod, rolbypassrls）连接 → deny 对无上下文裸路径不生效（superuser 绕过 policy），隔离真正靠 hook SET ROLE ems_app；deny 对有上下文请求零行为变化（hook 总设 enforce_rls=true，fail-open 第①段对其本就不通过）。选项 A 收尾（用户拍板）：接受现状+记录限制，根治需 prisma 改非 superuser（独立项，prod 单租户 org_count=1 风险极小）**。验证：dev DB 四断言+shadow 5/5+phase1 26/26+flagon 全绿；prod 5 容器 healthy+ENABLE_RLS=true（无#168）+DB 断言（failopen 0/nocontext 0/bypass 94/不存在 org 0/null-org 0）+phase1-prod smoke 全绿。lessons #209。

---

## 横向批量迁移投产 — A+B+C 共 8 校区（2026-06-02 启动）

> 三标杆校区（114 珠峰 / 122 武汉加盟 / 113 井岸大规模）已覆盖形态矩阵，迁移工具收敛。本轮批量投产剩余直营。
> 范围：A 珠海直营 5（117/115/119/116/118 标准档）+ B 中山·南朗（121 优惠档）+ C 东莞（120 标准档）。
> 不在本轮：加盟外省 4（123 西安/126 榆林/124 神木黄庄/125 神木新村）+ 东莞星河城 127（旧库 franchise=1 加盟 + location/company 空，跳过）。

### 已完成
- [x] 旧库只读核实 8 dept（`_explore/00s_verify_pending_depts.ts`）：117/115/119/116/118/120/121 franchise=0 直营；127 franchise=1 加盟跳过（用户决策）。
- [x] `campus-config` 登记 7 校区（珠海标准档 1 / 南朗中山优惠档 2 / 东莞标准档 1；city 对齐旧库 location）。
- [x] 卡点1 — prod 字典城市规范化 东莞市→东莞 / 中山市→中山（`_sql/normalize_dongguan_zhongshan_city.sql`，对齐 SchoolDict「不带市」约定；先 pg_dump `premig_normalize_citydict_20260602_132934`）。验证 prod：东莞2313/中山954/武汉1908/珠海707 全不带市。
- [x] 卡点2 — prod 东莞+中山字典镜像 dev（`_sql/gen_dongguan_zhongshan_schooldict_dump.sql` → 3267 INSERT 灌 dev，0 冲突 0 错误）。dev 现：珠海707/中山954/东莞2313。
- [x] 03b 生成 7 校区别名草稿（`_data/school_alias_draft.d<dept>.csv`）。统计见下。
- [x] 【Codex stop-time】03_students 加 prod 门禁守卫：`minSchoolHits<=0` 时 prod+apply 在备份/连库前直接拒绝（防 dev 占位 0 静默流入 prod），dev 仍可 0 跑通；campus-config interface 注释强化。守卫验证通过 + tsc 0 错。lessons #224。
- [x] 【Codex stop-time 二次】migrate-campus 编排器 spawn 前加「prod 前置守卫预检」：防全链 apply 先 commit 01/02 再在 03 失败留跨阶段半迁移态；扫 willRun 阶段、minSchoolHits<=0 整体拒绝零写入，`--list` 不受影响。验证 A（prod apply 被拒无阶段执行）/ B（list 正常）通过。lessons #224。

### 草稿统计（auto=conf≥0.85 自动用 / low+none=待人工复核）
| dept | 校区 | city | 脏名 | auto | low | none |
|---|---|---|---|---|---|---|
| 117 | 湾仔沙 | 珠海 | 211 | 78 | 78 | 50 |
| 115 | 中珠 | 珠海 | 214 | 93 | 74 | 42 |
| 119 | 印象城旗舰 | 珠海 | 300 | 104 | 75 | 116 |
| 116 | 吉大 | 珠海 | 164 | 56 | 70 | 33 |
| 118 | 体育中心 | 珠海 | 176 | 61 | 59 | 51 |
| 121 | 南朗 | 中山 | 132 | 26 | 17 | 84 |
| 120 | 东莞 | 东莞 | 289 | 78 | 19 | 183 |

### dev 验证进展（2026-06-02）
- [x] 别名复核工作流定案（用户选「复核高频 top33」+ 长尾异步）：3 源拼装 reviewed（人工 `filled` > 珠峰/d113 基底 > 草稿 auto），`_explore/build_reviewed_zhuhai.ts` + `build_review_worklist.ts`；03_students + 编排器双层 prod 守卫强制 minSchoolHits 标定（lessons #224）。
- [x] **珠海 5 校区 dev 全链全绿**（117/115/119/116/118）：各 9 阶段 0 违例，核心交易数据 100%。学校 auto-only 命中：117=29%(已落地机器A组8+用户真名B组6)/115=22%/119=31%/116=10%/118=41%；复核上限多在 70-85%（116 吉大 low 70 条覆盖 1358 名 ROI 极高；117 长尾+跨区误配天花板 39%）。worklist 均已生成待异步复核。北大附属更名青鸟北附 → 字典缺校待补。

### 待办
- [ ] 别名复核异步：各校区 worklist 交校管填真名 + 字典缺校补录（青鸟北附等），加 `filled` 重跑。
- [x] B 中山(121)/C 东莞(120) dev 全链全绿（`build_reviewed_zhuhai --no-base` 纯 auto）：121 命中 91/1392、120 命中 104/1823（无基底命中低）。**修 06c 重名教室门禁 bug**（东莞两套 A/B+剧场，门禁原始行数→去重名数，lessons #225）。**本轮 7 校区 dev 全齐**。
- [ ] 各校区 `school_alias_reviewed.d<dept>.csv`（珠海复用 51+88 基底 + auto；中山东莞 03b 草稿复核）。
- [ ] dev 全链验证（`migrate-campus.ts --dept=N --apply`）+ 跑出实际命中后回填 `campus-config.minSchoolHits`。
- [x] **prod 投产完成（2026-06-02）**：7 直营校区（121/116/118/115/119/120/117）全链 prod 上线，每校区独立 pg_dump + 9 阶段 + 05_orders 分批 + 0 违例（121 先验证流程，其余 6 后台批量）。独立对账（superuser 绕 RLS）：**10 校区 / 学生 21998（原 7143+新 14855）/ 订单 20440 / org=2 不变（7 直营挂 HQ）/ campus=10 / 金额不变量 0 违例**，各校区学生数逐一匹配 dev。隧道用毕关闭。**坑**：zsh 的 `.` 对无 `/` 文件名搜 $PATH，须 `. ./.env.production.local`。
- [ ] 学校命中异步提升：各校区 worklist 交校管填真名（116 ROI 极高 70 条→1358）+ 字典缺校补录（青鸟北附）→ 补 filled + prod 重跑 03_students。
- [ ] 加盟外省 4 校区（123 西安/126 榆林/124 神木黄庄/125 神木新村）下一批（独立 org + p3_tenant_isolation）。
- [ ] 07_members 家长 + 07b 共享员工 UserCampus 后置补全。

---

## prod 整库推倒重建 + 114 干净重迁（2026-06-02）
> 用户判定上轮投产「字典乱 + 过程不完善」→ 重置 prod 从头来过，先 1 校区（斗门珠峰 114）试跑「重置→字典→重迁」新流程。**上面「横向批量迁移投产」的 10 校区已被本次重置推倒。**

### 已完成
- [x] **Phase 0 只读盘点**：prod 零真实业务（教务表全 0 / 微信绑定全 0 / 唯一非迁移=cron 通知 12+校英验证日志 23，createdAt 分布辨识）→ 整库推倒安全
- [x] **字典固化 + import 脚本**：prod 导出版本化 `school_dicts_seed.csv`(5882) + 新建 `import-school-dicts.ts`（city 归一化可复现，替代 UI 导入+prod SQL 改 city）
- [x] **dev 完整彩排**：`deploy.sh dev db-reset`→import→清 dev idmap→`migrate-campus --dept=114 --apply --include-products`（10 阶段全绿/命中 767）
- [x] **prod 重置**：`deploy.sh prod db-reset`（修 rm 权限 bug #226：`docker exec -u root` 删 seed-data；db-reset 加显式清字典步骤）
- [x] **prod 迁移 114**：清 prod idmap + import 字典 + `migrate-campus --dept=114 --prod --apply --include-products`（10 阶段/学生 1083/订单 1934/课时 1957/金额违例 0/挂 HQ）
- [x] **字典脏数据全清**（UI 误导入 678 列错位脏行 #228）：school_dicts 6560→0（含解 student_details.campusSchoolId 引用 + 删 campus_schools）
- [x] **UI 导入修复 #228**：前端跳表头+列错位检测 + 后端 `importSchoolDictRowSchema` city/name refine，`ssh-deploy` 部署生效（用户已用修复版干净导入珠海字典 715）
- [x] **catalog 冲突修复 #227**：`seedCatalog({skipCourseCatalog})` prod 传 true（catalog 全由迁移提供）+ 清 prod seed 占位 catalog（`id LIKE 'seed-%'`）→ 纯迁移真实 13 分类/34 课程/342 SKU
- [x] **学校命中恢复**：用户 UI 干净导入珠海字典 715 → 重跑 `03_students --dept=114 --prod`
- [x] **Codex stop-time 修复（lessons #229）**：本轮 5 条机器推断别名未严格复核被当已复核写 prod → 移出 reviewed + 重跑 03 回纯人工复核基线（命中 **750**/51 条）+ 清 5 个孤立 CampusSchool；5 条进待终审清单
- [x] **🔁 FINAL 从头重置重迁 + dev=prod 镜像（2026-06-02，铁律 #230/#231 确立后端到端走通）**：① 用户 `db-reset prod`（骨架 org1/admin1/政策11/配置3/**catalog0** skipCourseCatalog 生效）② 用户 UI 导入珠海字典 **715**（lessons #231：db-reset 必清字典，「导字典」是 reset 后必备步骤、03_students 前就位，**Agent 须主动提醒时机**）③ 清 prod idmap(10) ④ `migrate-campus --dept=114 --prod --apply --include-products` 10 阶段全绿（命中 **750**/金额违例 0/孤立 0/RLS 可见性实际==期望）⑤ **pg_dump prod → restore dev**（新机制：`--data-only --disable-triggers --exclude-table=_prisma_migrations` + `_sql/truncate_dev_for_prod_mirror.sql` 清 dev + restore；schema/role/密码不动，只复制数据）。dev 12 项核心计数 + 命中750 + 金额0 + 字典715 **逐项== prod**（可复现性验证通过）。⚠️ **dev admin 登录密码现 = prod admin 密码**（data-only 含 prod users hash；ems_app 连接密码不变）。

### prod 现状（⚠️ 已被本会话「二次干净重迁」推翻 — 见下方新段）
~~org=1 / campus=1(斗门珠峰) / 学生 1083 / 订单 1934 / ... / catalog 13-34-342(纯迁移真实) / 字典 715~~
↑ 此快照已作废：本会话 **catalog-loss 修复（catalog 改 seed 拥有 18 活跃 + 迁移 342 归档【历史】）+ 字典治理（UI 单源、清零待重导）** 触发又一次重置。**当前 prod = 干净 seed 基线**（org=1 / users=1 / 活跃 SKU=18 / 业务全 0 / 字典 0 / 本地 prod idmap 全空），等二次重迁。

### 待办（下一批）
- [ ] 其余校区按新流程铺开：你 UI 导入对应城市字典 → `migrate-campus --dept=N --prod --apply` → 重跑 03 命中（珠海其余 5 + 中山 121 + 东莞 120 + 加盟外省 4）
  - ⚠️ **重迁前须复核 reviewed.d<N> 的 auto 映射**（lessons #229）：d115-121 由 build_reviewed 拼装混入大量 draft auto（d119 92/d120 全 auto/d115 84），**03_students prod 守卫会拦截含 `auto:` 的 reviewed**。逐条人工核对真名后改 note 去 `auto:` 前缀（标人工复核）或移除（存疑则 campusSchoolId=null）。d113/d122 已是纯人工复核(auto=0)可直接用。
- [ ] **114 学校别名待终审**（lessons #229）：本轮移出的 5 条机器推断（QZXX 齐正?/ZHSZHXX 三灶海澄?跨金湾/西埔新徽实验?井岸新徽?/白蕉新城?香洲新城?/金茂较确信）+ B 类 12 个高频未命中，交校管逐条确认真名后加 reviewed 重跑 03（命中可由 750 升）
- [ ] 114 家长 `07_members` + 共享员工 `07b_link_shared_staff_campus` 后置补全（本轮 10 阶段未含）
- [ ] 加盟外省 4（123 西安/126 榆林/124 神木黄庄/125 神木新村）独立 org + p3_tenant_isolation 多租户隔离验证

---

## 二次干净重迁 + migrate-all 一键全迁工具（2026-06-02 二轮）
> 用户规则重申：「任何新方法/结构/代码改动 → 从重置数据库开始，保证 prod/dev 一致，完善迁移工具，最终一把迁移过来」。本会话 catalog-seed 化 + 字典 UI 单源 + 新建 migrate-all 均属代码改动 → 触发又一次从头重迁。
> **3 决策（AskUserQuestion 拍板）**：① 字典 = prod UI 单源 → pg_dump 镜像 dev（不分叉）② 范围 = 仍只 114 试跑（工具建好但首次用 114 验证）③ 工具 = 新建 migrate-all 一键编排。

### Phase A — 完善迁移工具 ✅ 已完成（本地可逆，已批准）
- [x] **新建 `migrate-all.ts`**：顶层一键编排，遍历 campus-config 依赖序（catalog-builder 114 优先）、复用 migrate-campus 作子编排；支持 `--depts=` 子集 / `--from-dept=` 续跑 / `--list`；全程一次 pg_dump（首 dept 自备份，其余透传 --skip-backup）；catalog 检测 `_idmap/06_products.<target>.json` 缺失则首 dept --include-products。smoke 3 变体全对（dev 全 10 复用 / 114 试跑 / prod 114 标 [建 catalog]+[整库 pg_dump]）+ tsc 0 错。
- [x] **Codex stop-time 加固（lessons #234）**：严格参数白名单 fail-fast——单数 `--dept=`（与 migrate-campus 混淆）/拼写错/裸位置参/非数字 token/未登记 dept 全 `exit=1`，**不再静默默认全量**（防 prod 想迁 1 个却迁全部）。6 非法路径 + 2 正常路径 smoke 全验证。
- [x] **migrate-campus.ts 加顶层 `--skip-backup` 透传**：`firstApplyRun = !skipBackupTop`，支撑 migrate-all 全程一次快照（单独跑 migrate-campus 行为不变）。
- [x] **修 migrate-campus.ts:46 03_students prep 注释**：「导入 SchoolDict」→「UI 导入·唯一权威源·服务端归一化·禁脚本/CSV 旁路」。

### Phase B — dev 预演（先验证再碰 prod）✅ 全绿（2026-06-02）
- [x] **B1（用户）UI 导入字典到 prod**：珠海字典 715（幼 432/小 191/初 92），city 带「市」=0（归一化生效）、全珠海。
- [x] **B2 pg_dump prod（含字典）→ restore dev**：data-only 机制（`--data-only --disable-triggers --exclude-table=_prisma_migrations` + `truncate_dev_for_prod_mirror.sql`）。dev AFTER 逐项==prod：dict 715 / skus 18 活跃（旧 360 残留清掉）/ orgs 1 / users 1 / policies 11 / 业务 0。
- [x] **B3 清 dev idmap**：`rm -f _idmap/*.dev.*`（10→0，含 06_products.dev.json）。
- [x] **B4 dev 一键试跑 `migrate-all --depts=114 --apply`**：10 阶段 30s 全绿；catalog --include-products 建 34 课程/342 SKU 全归档【历史】（seed 18 活跃不动）；订单 1934 / 课时 1957 / periodRemains 29160==旧库。
- [x] **B5 dev 对账**：命中 750/未匹配 270（reviewed 51/auto 0/门禁 740）；学生 1083/订单 1934/课时 1957/41 校；金额违例 0；catalog 18 活跃+342 归档；孤儿引用 0。**与历史基线逐项一致**。

### Phase C — prod 试跑 114（每 prod 写步骤独立确认）✅ C1-C3 全绿（2026-06-03）
- [x] **C1** 确认本地 prod idmap 空（核实 0 文件）+ prod 干净基线（orgs1/users1/skus活跃18/dict715/students0/orders0）。
- [x] **C2** `migrate-all --depts=114 --prod --apply` 10 阶段全绿 450.6s（自动 pg_dump 快照 `premig_01_org_campus_d114_2026-06-03` + 114 带 --include-products 建 342 历史目录归档）。
- [x] **C3** prod 对账全绿：orgs1/campuses1/students1083/orders1934/class_hours1957/dict715；命中 **750**/未匹配270（门禁740）；金额违例 **0**；catalog 18活跃+342归档【历史】；孤儿期 0；订单状态 0=256/10=1678；payment1934/deposit21(¥9100)/referral382/agreement1676。**prod 逐项==dev 预演库**（agreement 日志1713 vs 落库1676 已查清=去重前尝试计数口径，dev/prod 独立跑同落1676）。
- [x] **C4** pg_dump prod(data-only/--disable-triggers/排除_prisma_migrations 4.3M·82 COPY 段) → truncate dev → restore，**dev 现为 prod 字节级镜像**：org_id `cmpxaguoi…`/campus_id `cmpxhop…` 同 ID 命中 + 全套计数逐项==prod（students1083/orders1934/class_hours1957/payments1934/agreements1676/dict715/sku18活跃+342归档/命中750/金额违例0）+ _prisma_migrations 72 保留。临时 dump 含 PII 已删。

**✅ Phase C 全部完成（2026-06-03）。migrate-all 一键编排工具经 114 单校区端到端验证通过；prod=dev 完整镜像达成。下一步 Phase D（全量铺开）须用户另行启动。**

### Phase C 工具加固（2026-06-03 Codex stop-time #235）✅
- [x] 修复 prod 前置守卫漏判「reviewed CSV 缺失」→ 半迁移风险：① migrate-campus 守卫补缺失分支 ② 抽 `lib/reviewed-alias.ts` 单一真相源（路径约定+auto计数，消除 03_students/migrate-campus 漂移）③ migrate-all 加批量前置守卫（多 dept 迁第一个前对全部预检）④ 守卫上移到 `--list` 前可预览 prod 就绪性。验证 B1/B2/B3 失败分支 exit1 + A pass + C(dev)跳过 + tsc 0。lessons #235 沉淀。

### Phase C 工具加固 二（2026-06-03 Codex stop-time #236）✅
- [x] 修复 prod 前置守卫漏判「目标库 SchoolDict 未就绪」→ 半迁移风险（#235 同源，前提从「本地文件」变「目标库状态」）：03_students 阶段内本有「reviewed 映射须全部命中 SchoolDict」校验，但第 3 阶段才跑 → 字典未 UI 导入/导错城市时 01/02 已写 prod。① `lib/reviewed-alias.ts` 加纯函数 `loadReviewedEntries`+`reviewedMissingInDict`（统一解析+判定）② `etl.ts` 加 `checkSchoolDictReadiness(prisma,city,deptId)` ③ 03_students 阶段内校验改用同函数（杜绝判定逻辑漂移）④ migrate-campus/migrate-all 守卫加 ④ dict 就绪（写库前经隧道查目标库，dictCount=0 或 missing>0 整体拒绝）⑤ dict 检查异步→守卫尾部包 async IIFE，`--list && !PROD_DIRECT_URL` 优雅降级。验证：tsc 0 + checkSchoolDictReadiness 单测（珠海/114 dictCount=715 missing=0；不存在城市 dictCount=0）+ migrate-campus/migrate-all `--list --prod --apply` 无隧道走 skip-dict 提示 + 03_students dev dry-run dict 校验输出「✅ reviewed 51 条全部命中」与重构前逐字一致。lessons #236 沉淀。

### Phase D — 全量铺开（启动 2026-06-03）
- [x] **113 斗门井岸（直营·HQ·珠海）已迁 prod**（2026-06-03）：本轮迁 113 时发现并修复迁移工具**空订单缺陷**（虚拟 SPU 单跳过 item 却建 Order/Payment → 空壳；方案 C1 建无关联记录 OrderItem 保留收款痕迹 / lessons #237）→ db-reset prod 全链重迁 114+113 修复版。**两校区空订单全 0**（修复前 114=273/113=928）；虚拟记录项 1211 项 ¥70.5 万保留；命中 114=750/113=3725；违例 0；periodRemains==旧库；dev=prod 镜像 + Meili reindex（students 6324/orders 7317）。**当前 prod：org=1(HQ) / campus=2(斗门珠峰+斗门井岸) / 学生 6324 / 订单 7317。**
- [x] **116 吉大 / 118 体育中心（直营·HQ·珠海）已迁 prod**（2026-06-03/04）：别名复核做透（lessons #238 体育中心 778→762、#239 吉大 auto碰撞审计）。见 commit 40ccf00 / 9cb0a40。
- [x] **117 湾仔沙（直营·HQ·珠海）已迁 prod**（2026-06-04）：reviewed.d117 复核做透 66 条 auto（改 5 裸名跨区误配→香洲区版本 / 删 1 横琴歧义 / 保留 59，auto 清零，lessons #243）→ 9 阶段全链 prod 一次过：Order 1498 / Payment 1498（定金 39·¥15676）/ ClassHour 1872 / periodRemains 20434（==旧库）/ 教室 13 / 跳过 37 / 0 违例。命中 1063≥门禁 957。prod 抽查：香洲区一/二/三/四小各 125/193/189/3 人，误配目标（保税区/横琴）全 0。**当前 prod：org=1(HQ) / campus=5（斗门珠峰+斗门井岸+吉大+体育中心+湾仔沙）。**
- [x] **115 中珠（直营·HQ·珠海·香洲区）已迁 prod**（2026-06-04）：reviewed.d115 复核做透 84 auto（**71 接受 + 8 改正 + 5 放弃**，auto 清零，lessons #244）→ 修 05_orders `VIRTUAL_SPU_RE` 加「押金」（全库唯一押金 SPU 图书押金 100 元，#237 模式）→ dev 预演 9 阶段全绿 → prod 一次过：Order 2258 / Payment 2258（定金 59·¥16697）/ ClassHour 2586 / periodRemains 17893（==旧库）/ 教室 11 / 跳过 47 / 0 违例。命中 472≥门禁 429。prod 抽查：改正目标（香洲区实验学校/南屏镇中心幼儿园/斗门镇中心小学）各 10/3/1 人，误配目标（三灶/井岸西埔/横琴子期）全 0。**当前 prod：org=1(HQ) / campus=6（+中珠）。**
- [x] **119 印象城旗舰（直营·HQ·珠海·香洲区）已迁 prod**（2026-06-04）：reviewed.d119 复核做透 **91 auto**（迄今最大量：**42 拼音精确 + 35 中文子串接受 + 5 改正跨区误配 + 9 放弃**，auto 清零，lessons #245）→ dev 预演 9 阶段全绿 → prod 一次过：Order 1610 / Payment 1610（定金 13·¥7122）/ ClassHour 1376 / periodRemains 16459（==旧库）/ 跳过 41 / 0 违例。命中 620≥门禁 566。prod 抽查：改正目标（高新区北师大实验/金湾航空新城/香洲蓝天小耶鲁/香洲蓝天海洋）各 2/1/1/4 人，误配目标（斗门实验/斗门蓝天/斗门乾务中心/保税区第一/横琴子期/白蕉新城）全 0。**当前 prod：org=1(HQ) / campus=7（+印象城旗舰）。**
- [x] **121 南朗（直营·HQ·中山·南朗街道·优惠档 priceTier=2，首个跨城市校区）已迁 prod**（2026-06-04）：reviewed.d121 复核做透 **26 auto**（**7 拼音精确 + 10 中文子串接受 + 7 改正 + 2 放弃**，auto 清零，lessons #246）→ prod→dev 镜像中山字典 912 后 dev 预演 9 阶段全绿 → prod 一次过：Order 1721 / Payment 1721（定金 47·¥13295）/ ClassHour 2142 / periodRemains 17896（==旧库）/ 0 违例。命中 89≥门禁 81。prod 抽查：6 改正目标各命中 1（海湾第一/海湾城锦绣/石岐中心/阿丁莱有限公司/火炬中心/火炬第四；石门村本批无引用），5 误配旧目标（南区第四/西区中心/南区第一/三乡智慧树/南朗崖口）全 0。**关键新坑**：reviewed 的 matched_name 会随字典 UI 演进漂移（海湾敏捷→锦绣、阿丁莱→阿丁莱有限公司），投产前须全量校验「别名 target 存在于目标库字典」。**当前 prod：org=1(HQ) / campus=8（+南朗）。**
- [x] **120 东莞（直营·HQ·东莞·南城·招新档 priceTier=1，首跨城市末个直营）已迁 prod**（2026-06-04）：复核做透不止 78 auto——**学生主体 1191 人在 worklist 拼音首字母码**（reviewed auto 桶仅覆盖 104 人）。用户选方案 1（freq≥5/82%）：解码 49 高频码（22 接受 + 27 放弃）+ 78auto→37 保留（34 接受 + 3 改正 + 41 剔除：8 裸名 + 33 缺失品牌幼儿园），auto 清零 → prod→dev 镜像东莞字典 1024 后 dev 预演 9 阶段全绿 → prod 一次过：Order 1509 / Payment 1509（定金 17·¥6528）/ ClassHour 1859 / periodRemains 11765（==旧库）/ 0 违例。**命中 104→605（5.8×）**≥门禁 544。prod 抽查：南城阳光第九 163（=153码+10名完全吻合）/第八 170/光大新亚 57/东华 36；改正东城第八 18/东莞市实验幼儿园 3；误配旧目标大岭山镇实验幼儿园/万江第八小学全 0。**两大新坑**（lessons #247）：① 复核做透 ≠ 复核 auto 桶，高频脏名可能全在 worklist 须按 freq 解码 ② psql `\pset fieldsep` 字段分隔符 bug 致字典核对假象，改单列 `name@@level` 防弹法直查。**当前 prod：org=1(HQ) / campus=9（+东莞）。本轮直营全部完成。**
- [x] **122 武汉中南（加盟·独立 org=WHZN·武汉·标准档 priceTier=1，首加盟·首个真实双租户 RLS）已迁 prod**（2026-06-04）：字典换版（旧 1875 富字典→官方整理版 3166）→ 旧 reviewed 127 条对新字典 34/116 失配 → 镜像新字典 prod→dev + 重跑 03b + 复核做透 filled 121（58 fullpy/cn_exact 可靠桶 + 12 cn_contains 具体校 + 51 ACCEPT/换版改正）+ discard 35（cn_contains「武汉」核心词退化误配武汉小学 + 保育院/裸名/培训机构），auto 清零 + reviewed 121 全命中 → dev 预演（priceTier 改 1 后幂等重跑）9 阶段全绿 → prod 一次过：Order 447 / Payment 447 / ClassHour 999 / periodRemains 10190（==旧库）/ 0 违例。**命中 460→565（+23%）**≥门禁 508。**加盟隔离 dev+prod 双验**：org HQ→2，注入实测 HQ 上下文 0 泄漏 WHZN / WHZN 上下文恰 447·828·447·999·0 泄漏 HQ。prod 抽查救回项：武汉小学 110/瑞景校区 20/水果湖一 16/军区幼儿园 14。lessons #248。**当前 prod：org=2(HQ+WHZN) / campus=10（+武汉中南，首加盟）。**
- [x] **123 西安曲江（加盟·独立 org=XAQJ·西安·标准档 priceTier=1，第二加盟·首个三租户 RLS）已迁 prod**（2026-06-04）：官方整理版字典 3644（初372/小1279/幼1993，UI 导入跳过 0）→ prod→dev 镜像 → 03b 草稿 42 脏名 → 复核做透 filled 27（review:filled 11 + review:fix 16：三小/二小/西安第五核心词退化改正 + 航天一小错学段改正 + 拼音码还原 8）/ discard 13（QS/ZW 噪声 + 中海/品格裸名歧义 + 字典无 + 首字母码不可还原），auto 清零 + reviewed 27 全命中 → dev 预演 9 阶段全绿 + RLS 双向 0 泄漏 → prod 一次过：Order 154 / Payment 154 / ClassHour 134 / periodRemains 3749（==旧库）/ 0 违例。学生 536（旧库 539 去重 3）。**命中 58**（==filled freq 之和；旧库校名 87% 为 QS/ZW 噪声占位 468，真实校名仅 ~71）≥门禁 52。**三租户隔离 dev+prod 双验**：XAQJ 恰见 536·154、泄漏 HQ/WHZN=0；WHZN 仍 828 不受影响、泄漏 XAQJ=0；HQ 泄漏 XAQJ=0。prod 抽查救回：曲江三小 13/曲江五幼 8/曲江第二学校 7/培尔森 4/城市之光 4/品格世界城 3。lessons #249。**当前 prod：org=3(HQ+WHZN+XAQJ) / campus=11（+西安曲江，第二加盟）。**
- [x] **126 榆林高新（加盟·独立 org=YLGX·榆林·标准档 priceTier=1，第三加盟·首个四租户 RLS）已迁 prod**（2026-06-04）：旧库 location/company/address 全空，city=榆林 由用户导入字典锁定（00s 核实 name=榆林高新校区）。**字典覆盖缺口救回（本轮主线）**：用户首版字典仅 96（幼儿园 sheet 0 条高新区园 + 小学缺多数高新/榆林市序号校）→ dev 首轮命中仅 42 → 从旧库学生 fullpy 拼音码反建 33 条校名（幼21/小12）写进 `榆林市学校字典.xlsx` → 用户 UI 导入（字典 96→129）→ prod→dev 重镜像 + 重跑 03b/复核（filled 7→45/discard 42→4）+ 重迁 → **命中 42→143（真实校名 143/145=98.6%）**。dev 预演 9 阶段全绿 + 四租户 RLS → prod 一次过：Order 211 / Payment 211 / ClassHour 562 / periodRemains 10120（==旧库）/ 0 违例。学生 320。**四租户隔离 dev+prod 双验**：YLGX 恰见 320·211·211、泄漏 HQ/WHZN/XAQJ=0；WHZN 仍 828、XAQJ 仍 536（零副作用）、泄漏 YLGX=0。未命中仅 44 QS/ZW 噪声 + 2 条不可还原拼音码。lessons #250。**当前 prod：org=4(HQ+WHZN+XAQJ+YLGX) / campus=12（+榆林高新，第三加盟）。**
- [x] **124 神木黄庄 + 125 神木新村（第四加盟·同一加盟商两校区·共享 org=SM·标准档·首个「一 org 多加盟校区」+ 首个五租户）已迁 prod**（2026-06-05）：① 共享 org 机制——01_org_campus org 按 code upsert + campus 按 name 各建 → 124 建 org=SM+神木黄庄、125 复用同 org+神木新村（零代码改动，类比 HQ 挂多直营校区）。② **全噪声校区**（学生校名 100% QS/ZW 占位、0 真实校名）→ 引入 `campus-config.noiseOnly` flag 跳过 minSchoolHits 门禁（0 命中是真实值），配双不变量自证（①reviewed 必空 ②源头零真实校名）× 三入口（migrate-campus/migrate-all prod 前置守卫 + 03_students 事务内）× 单一真相源 `lib/school-noise.ts`，Codex 7 轮 stop-gate 锤实。prod 一次过：学生 219（黄庄119+新村100）/ Order 238 / Payment 238 / periodRemains 3339+1902==旧库 / 违例 0 / 命中 0。**五租户隔离 dev+prod 双验**：SM 见两校区 219·238·238（distinct campus=2）、泄漏 HQ/WHZN/YLGX=0；WHZN 仍 828、YLGX 仍 320（零副作用）、泄漏 SM=0。lessons #251。**当前 prod：org=5(HQ+WHZN+XAQJ+YLGX+SM) / campus=14（+神木黄庄+神木新村，第四加盟）。**
- [x] **127 东莞星河城（第五加盟·独立 org=DGXHC·东莞·标准档 priceTier=1，首个六租户）已迁 prod**（2026-06-05）：旧库 `name=东莞星河城校区`+franchise=1，**location/company 空但 address=「东莞市东城街道…星河城…」锁定 city=东莞**（00t 只读核实，纠正旧 todo「无法判定」误判）。**复用 120 东莞直营已导字典 1024 条**（SchoolDict 全局按 city 不分 org）→ 无需用户再导字典（与 123/126/124/125 新城市先导字典的最大区别）。复核做透 filled 5（auto 3 抽查无碰撞：东城虎英小freq9/机关幼/高埗实验幼 + 人工 fix 2：莞师附小→东莞师范学校附属小学、中海未来全拼码还原）/ discard 19（QS83+ZW39 噪声 + 民办园字典确无 16 + 拼音首字母码 + 附小裸名），auto 桶清零（首次 prod 被 #229 守卫拦截→3 auto 回写 filled）→ dev 预演 9 阶段全绿 + 六租户 RLS → prod 一次过：Order 142 / Payment 142 / ClassHour 69 / periodRemains 2206（==旧库）/ 0 违例 / 教室 4。学生 155。**命中 13**（==filled freq 之和 9+1+1+1+1）≥门禁 11。**六租户隔离 dev+prod 双验**：DGXHC 见 155·142·142（distinct org=1）、泄漏 HQ/WHZN/XAQJ/YLGX/SM=0；HQ 仍 21181、SM 仍 219（零副作用）、泄漏 DGXHC=0；无上下文 deny=0。lessons #252。**当前 prod：org=6(HQ+WHZN+XAQJ+YLGX+SM+DGXHC) / campus=15（+东莞星河城，第五加盟）。旧库全部直营+加盟校区迁移完成。**

### 全局搜索 full reindex 权威重建 — 孤儿清理（2026-06-05，承 #253 副发现）✅
- [x] 抽 `replaceIndexDocs(indexName, docs)`：先扫索引现存 id 删孤儿差集（索引有/DB 无）再 upsert → 索引成为 DB 精确镜像；零空窗（孤儿不在最新集，先删不动存量）。`syncAll` 10 个 `syncXxx` 全改用。
- [x] 安全阀（只留一道）：`docs.length===0 且 indexTotal>0` 拒绝清库（防 RLS deny/连接故障 0 行误清整库，stale 优于搜索全灭）。移除初版比例阀（`docs<索引×0.5`）——它把"重度 bloat 合法 de-bloat"误判为 under-fetch，反噬去孤儿目标（dev users 340<936×0.5 被挡）；真·非零 partial 已被"全入口强制 runWithRlsBypass"架构杜绝。
- [x] dev 验证 `verify-search-orphan-prune-dev.mjs` 全绿（植入孤儿→init→轮询 404 + 存量无损 + 收敛）+ 10 索引全 == DB（students 31370→23239 / users 936→340 / classes·refunds 合法空表手动清零）。lessons #254 沉淀（含比例阀反噬 + 合法空表盲区 + Meili 异步测试竞态三坑）。

### 全局搜索"精确匹配被埋 + 回车跳错"修复 — 跨索引最佳匹配置顶（2026-06-05）✅
- [x] 实证根因：纯前端。Meili `_rankingScore` 早已区分（吕金鉴 0.996 vs "吕"前缀 0.33），但 10 索引按固定类别顺序平铺、无跨索引全局排序 → 精确匹配埋在员工组、cmdk 默认高亮首个 DOM 项 → 回车跳错。
- [x] 后端 `search-query.service.ts`：`.search()` 加 `showRankingScore:true` + `computeBestMatches()`（最高分≥0.9 且 最高分−中位数≥0.25 才产出，避"吕"/"张伟"误置顶）→ 返回 `bestMatches`。`search-types.ts` 加 `BestMatch`/`BestMatchKind` 类型。
- [x] 前端 `command-palette.tsx`：顶部「⭐ 最佳匹配」组（按 kind 派发，value 前缀 `best:`，行尾类别标签）+ 受控高亮（`<Command value onValueChange>`，默认=最佳匹配，退化=首个非空分组首项）→ 回车直达。
- [x] 验证：tsc 0 + `verify-search-best-match-dev.mjs` 后端 6 断言 + UI E2E（首组=最佳匹配/首项=吕金鉴·员工/data-selected=true/回车跳 settings?tab=users）全绿。
- [x] **prod 已部署（2026-06-05，commit 64d107b @ 分支 fix/search-best-match-ranking）**：ssh-deploy exit 0 + 健康 200 + server chunks 含 bestMatches（新代码上线铁证）+ prod Meili 打分逐项==dev（吕金鉴 0.996/学生 0.332 → 置顶；"吕"高分扎堆 → 不置顶）。分支待合并 main。

### 存量 PII / 凭证清理（2026-06-08）✅
承「补迁总部员工」提交时 Codex stop-gate 对手机号入文档的拦截，全仓扫历史存量 PII，分类处置：
- [x] **① 自撰文档手机号/身份证掩码**（6 文件 15 处）：INSTRUCTIONS.md / research_finance.md / research_leads.md / tasks/research_contract.md / tasks/lessons.md / tasks/todo.md。手机号 `前3****后4`、身份证 `前6********后4`（保留行政区码+校验位、抹出生日期）。纯文档示例/历史记录，无逻辑依赖。MEMORY.md 同步掩码（本地记忆，非 repo）。
- [x] **② 逆向抓包产物移除跟踪**（`output/network_logs/` 94 文件：1874 手机号 + 68 身份证 + 7 处管理员明文密码）：`git rm -r --cached` + gitignore。schema 已蒸馏进 research_*.md（已脱敏），原始报文仅本地参考。
- [x] **③ 逆向探索脚本移除跟踪**（32 文件 `scripts/0~16*.js` + `explore-contract*.ts` + `tests/explore/`：硬编码旧系统 prod 账号/密码/域名）：`git rm --cached` + gitignore 三模式（`scripts/[0-9][0-9]*_*.js` / `scripts/explore-contract*.ts` / `tests/explore/`）。一次性产物，本地保留。
- [x] **④ 活跃 AB 测试 helper 凭证 env 化**（`tests/e2e/ab/helpers/legacy-auth.ts`）：硬编码账号/密码改 `process.env.LEGACY_USERNAME`/`LEGACY_PASSWORD`（沿用既有 `LEGACY_DB_*` 约定）+ 惰性守卫（仅登录时校验抛错，不在模块顶层）；凭证写进 `.env.development.local`（已 gitignore）+ `playwright.config.ts` 用 dotenv 加载该文件供 AB 测试。`LEGACY_URL`/`LEGACY_API` 是公开 API 基址（research 文档已记载）非凭证，保留。tsc 0 错。
- [x] **不碰（铁律）**：`prisma/seed.ts`（51 手机号是 `13800001xxx` 编造顺号假数据 + 固定 dev 密码）；`tests/**` + `verify-*.mjs` 约 200 文件的 dev seed 登录密码（打本地 dev、非 prod 凭证，改即破测试套件）。
- 遗留：git **历史**旧 commit 仍含上述明文 —— 彻底抹除需 filter-repo/BFG + force-push main（重写已推送历史，风险大），单独决策、未默认执行。lessons #263。

## 校区合同章迁移收编七牛 + PDF 公章 /api/file 修复 (2026-06-12)
**背景**：迁移数据 contractSealUrl 存旧 CDN `statics.beloveddrama.com` 完整 URL，CSP img-src 无该域 → 编辑弹窗裂图；反向隐藏 bug：新上传公章存 `/api/file/{key}`，agreement-pdf 只认 http/data: 前缀 → 新公章 PDF 不盖章。方案 B（用户已批）。
- [x] ① lib/qiniu.ts 加服务端上传 helper uploadBufferToQiniu（form_up，幂等可覆盖）
- [x] ② admin 路由 /api/admin/migrate-campus-seals（dry-run 默认；下载旧 CDN → 传 system/seals → contractSealUrl 改 /api/file/{key}）
- [x] ③ agreement-pdf.service.ts 公章预下载加 /api/file/ 分支（signAttachmentUrl 转签名 URL 再 fetch）
- [x] ④ dev 验证 16/16 全绿（verify-campus-seal-migration-dev.mjs：dry-run 可达性/迁移/中文文件名/代理 200/幂等）+ Playwright 弹窗 img naturalWidth>0
- [x] ⑤ prod 部署 + 迁移 10/10 + 代理 200 + 幂等 scanned=0 + UI 弹窗红章渲染截图
- [x] ⑥（插队 P0）prod OOM 重启循环：remedials/pending count/list 全量载入 30.5 万行 → SQL 下推重写；prod countOnly 541ms/峰值 223MiB/30 分钟零 OOM。见 lessons #281
- **结果**：双修复 prod 已上线（0ed05b1 + e90076a）；contractSealUrl 外链清零，旧 CDN 依赖解除；新公章 PDF 盖章恢复

## 待补课 count「校区+最近30天」默认口径统一 (2026-06-12)
**背景**：P0 修复后 list 页（PendingTab）已默认 campusId+30 天，但三个 count 消费端仍全量计数（30.5 万对用户无意义、永远 99+，且与列表默认显示不一致）。用户拍板按此完善设计。
- [x] ① 常量单一来源 PENDING_REMEDIAL_DEFAULT_RECENT_DAYS=30（schemas/class.ts，前后端共用）
- [x] ② countPendingAttendances 加 recentDays 参数 + route countOnly 透传
- [x] ③ 三消费端统一带 recentDays=30：sidebar 徽标 / 补课管理 tab 徽标 / 首页 TodoCard（home-summary）
- [x] ④ 顺手修隐藏 bug：date 列 vs Date 参数 timestamptz 提升（Asia/Shanghai 会话时区把边界日整天吞掉），改 YYYY-MM-DD 字符串 + ::date 纯 date 空间比较。见 lessons #282
- [x] ⑤ dev 验证 5/5（verify-pending-count-window-dev.mjs：API vs psql 逐值对照 + list/count 同口径）+ Playwright 拦截确认徽标/列表请求都带 recentDays=30
- [x] ⑥ prod 部署 + verify-pending-count-window-prod.mjs 5/5 全绿（全局 14897/304992、校区 3847 逐值吻合、前端 13 个 countOnly 请求全带参）
- **结果**：count 与列表默认筛选完全同口径；无 recentDays 行为不变（列表「全部」选项语义保留）

## 七牛 IAM 子账号换钥 — dev 侧闭环 (2026-06-12)
**背景**：上次安全审计遗留「dev/prod 共用根账号 AK/SK」：bucket 虽分 ems-dev/ems-prod，但本地与 VPS 配的是同一对根密钥（`0dolf.../DByfY...`），dev 泄露=prod 全量可读删。
- [x] ① 用户在七牛控制台 IAM 建策略 `BenleEmsDevFull`（仅 Kodo + 仅 ems-dev 空间 + 全操作）+ 子用户 `ems-dev` 绑定，拿到独立 AK/SK（`IAM-` 前缀）
- [x] ② `.env.development.local:52-53` 换子账号密钥（用户操作）；compose `up -d --no-deps app-claude` recreate 注入（QINIU_* 走 compose 插值，`docker restart` 不重读 env）
- [x] ③ `verify-qiniu-dev-e2e.mjs` 全绿：容器 env / /api/upload 真传 / privateDownloadUrl 签名（token=IAM-... CDN 直拉 200，证明 IAM 密钥兼容上传凭证+私有下载签名）/ 测试对象删除
- [x] ④ prod 同方案完成：用户建 `ems-prod` 子账号并换 VPS `/opt/ems/.env.production.local:41-42`（AK=`IAM-_t***`，与 dev `IAM-bm***` 独立）+ 本地镜像同步 + `deploy.sh prod encrypt` 刷新 .enc + VPS `up -d --no-deps app-claude` recreate（~5s 恢复 healthy）
- [x] ⑤ prod 容器内验证 4/4 全绿（verify-qiniu-iam-prod.cjs docker cp 进容器跑：上传 200 / CDN 签名直拉 200 token=IAM- / 删除 200 / **越权反测 prod 子账号访问 ems-dev 被 403 拒**，bucket 隔离实证生效）
- [x] ⑥ 根密钥 `0dolfMT8...` 已停用（七牛要求至少一对启用密钥 → 先「新增」第二对（仅留控制台从不流转）再停用旧对）；停用后 dev e2e + prod 容器内三链路复验全绿，证明 IAM 子账号密钥独立于根密钥状态
- [ ] ⑦ 观察数日无异常后回「密钥管理」**删除**已停用的旧根密钥，泄露面彻底归零（待用户择期，控制台 1 分钟操作）
- [x] **顺手修复 chromium 占位 token（用户拍板「修」）**：`.env.development:39` `CHROMIUM_TOKEN` 占位符字面量 `"<GENERATED..."` 致 healthcheck 401 unhealthy 两周（prod 不受影响，token-len=64 healthy）。`openssl rand -hex 32` 写 `.env.development.local` 覆盖（模板注释本来就要求 .local 覆盖）+ recreate chromium/app → 双容器 healthy + 周报 PDF e2e 渲染 200 application/pdf 342KB（app→browserless ws?token= 链路实证）

## 系统设置「收款账户」Tab 下线收编 (2026-06-12)
**背景**：校区管理每行已有「收款账户」入口（弹窗，P2-A），系统设置顶部「收款账户」Tab（P1 全量列表）功能重复。用户拍板删 Tab。
- [x] ① settings/page.tsx 移除 merchant-accounts TabsTrigger/TabsContent/import + 旧深链/持久化 tab=merchant-accounts 兜底回默认 tab（防空白内容区）
- [x] ② AccountRow 类型抽到 merchant-account-types.ts（form-dialog / campus-dialog 共用），整删 merchant-accounts-tab.tsx
- [x] ③ 功能保全：campus-merchant-accounts-dialog 补「删除」按钮（原 Tab 独有能力，复用 DELETE /api/merchant-accounts）
- [x] ③b（Codex stop-gate 指出能力不等价后补）弹窗改渲染该渠道**全部账户行**（原只显示 primary 一条，同渠道多账户=轮换池场景其余账户不可见不可管理）+「新增」按钮常驻（原已有账户时新增入口丢失，无法再加轮换池账户）
- [x] ④ tsc 0 错 + eslint 0 警 + dev 验证 9/9 全绿（verify-merchant-tab-removal-dev.mjs：tab 移除/深链兜底/弹窗打开/删除按钮/**多账户全量渲染+新增常驻（临时账户建→断言→清理）**/底层 API 200）
- [x] ⑤ prod 部署 ssh-deploy + verify-merchant-tab-removal-prod.mjs 只读 8/8 全绿（tab 移除/深链兜底/弹窗 编辑删除一一对应/新增常驻×2/API 200×30条）；5 容器 healthy
- [x] ⑥（Codex stop-gate 二轮指出）campus_admin 入口丢失修复：旧 Tab 可见性是 isAdmin（含校管），「校区管理」Tab 却是 isSuperAdmin 专属 → 校管被删成无替代入口（settings:read/write 权限矩阵明确含 campus_admin + service orgScope 行级过滤）。恢复 merchant-accounts-tab.tsx 但可见性改 `isAdmin && !isSuperAdmin`：超管无重复入口（用户诉求保留），校管保留唯一入口；深链/持久化兜底改为仅对超管生效
- [x] ⑦ dev 12/12 全绿（新增第 5 段：临时建校管用户 + 容器内清 mustChangePassword（createUser 默认 true 首登跳改密页）+ 新 context 登录断言 Tab 可见/内容可用/校区管理 Tab 不可见，用毕删除）+ prod 重新部署验证
- **结果**：收款账户管理唯一入口=校区管理行内弹窗；底层 API / 表单弹窗 / 轮换开关均不动

---

## 字体细节打磨（taste polish · Noto Sans SC + Nunito + tabular-nums 自托管 woff2）2026-06-13

> 背景：layout.tsx 无任何 next/font（中文靠 OS 字体跨端不一致）；@theme 无 --font-sans；public/fonts 仅 1 个 16MB 未优化死 ttf（全仓零引用）；无数字对齐。面向大陆用户必须自托管 woff2（不依赖 Google Fonts CDN，铁律 7 项目背景）。
> 注：用户口中的「taste-skill」非真实可调用 skill；沿用项目既有 taste polish 工作流（token 驱动 + Playwright 探针验证 + dev/prod 双验，对齐最近 ab6d7c9 commit + verify-taste-polish 模板）。

**用户拍板 4 决策（AskUserQuestion）**：① 加载=混合（Nunito→next/font/local 自动 preload+零 CLS；Noto SC→@fontsource unicode-range 分片，全字符集按需不漏动态人名）② tabular-nums=全局 ③ 字重=400/500/600/700 四档 ④ 删 16MB 死 ttf。
**font 链**：`var(--font-nunito), "Noto Sans SC", ui-sans-serif, system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`

### 踩坑沉淀
- **Fontsource noto-sans-sc 两套组织方式**：`chinese-simplified-400.css`=单个 1.1MB 大文件（无 unicode-range，一有中文整包下载）；`400.css`=101 个 unicode-range 分片（Google Fonts 风格按需）。**要引 `400.css` 不是 `chinese-simplified-400.css`**。
- **next/font hash 命名 vs @fontsource 保留原名**：next/font/local 产物文件名纯 hash（不含 'nunito'），@fontsource woff2 保留 `noto-sans-sc-*`；验证脚本按 url 名匹配 Nunito 会假阴性，应按排除法 + FontFaceSet 互证。
- **dev 容器依赖隔离**：app_node_modules 是独立 named volume（非 host node_modules），host `npm i` 后须靠 `docker restart app-claude`（command 含 `npm install`）才进容器。

### Checklist
- [x] ① `npm i @fontsource/noto-sans-sc@5.2.9 @fontsource/nunito@5.2.7`
- [x] ② Nunito 四档 latin woff2（各 16KB，合计 72KB）复制到 `src/app/fonts/`
- [x] ③ `layout.tsx`：`localFont(--font-nunito, 四档)` + import 4 个 noto-sans-sc weight css + `<html className={nunito.variable}>`
- [x] ④ `globals.css @theme`：`--font-sans` 注入 + body `@apply font-sans` + `font-variant-numeric: tabular-nums`
- [x] ⑤ `git rm public/fonts/NotoSansSC-Regular.ttf`（-16MB）
- [x] ⑥ tsc 0 错 + `scripts/verify-font-polish-dev.mjs` **15/15 全绿**（font 链/顺序/tabular/FontFaceSet loaded/woff2 同源 200 font-woff2/零 CDN/Nunito 4+Noto 26 分片/旧 ttf 404/财务页对齐截图）
- [x] ⑦ `docker restart app-claude` 重建（npm install→prisma→next build standalone）→ 健康后验证
- [x] ⑧ 用户验收 → `041b7d6` commit+push main → `prod ssh-deploy`（6/6 步骤 + 健康门禁 1/2+2/2 全过，清 355MB dangling）+ `verify-font-polish-prod.mjs` **15/15 全绿** → 5 容器 healthy + caddy up

### ⚠️ P0 回归修复（Codex stop-time 复审抓出）— 删 ttf 误伤合同 PDF
- **根因**：删 `public/fonts/NotoSansSC-Regular.ttf` 前只从前端 CSS 视角 grep，漏了服务端 PDF 嵌字。`agreement-pdf.service.ts:222` `new PDFDocument({font: fontPath})` 构造即传字体 + `:230` `registerFont("CN")` 依赖该 ttf；文件缺失则 PDFKit 构造 throw → **041b7d6 上线后 prod 合同 PDF 生成全崩**。**ttf 非死资产，是合同 PDF 中文字体源**（PDFKit 自动 subset embed，文件大不影响 PDF 输出体积）。违反「删除前核清引用 + 举一反三」。
- **举一反三**：全仓 grep 两条 PDF 链路——① 合同 PDF（PDFKit+ttf，受损）② 报表周/月/年报 PDF（`pdf-render.service.ts` 走 puppeteer 远程渲染 HTML，**不依赖 ttf，不受影响**）。仅一处需修。
- [x] R1 `git checkout ab6d7c9 -- public/fonts/NotoSansSC-Regular.ttf` 恢复（16MB）
- [x] R2 verify-font-polish dev/prod「ttf 404」断言改为「前端零 ttf 请求」（前端走 woff2，ttf 仅留作 PDF 字体源；监听正则加 ttf/otf）
- [x] R3 新增 `scripts/verify-pdf-font-smoke.cjs` 回归脚本复现崩溃点；dev 容器内 **64KB %PDF 通过**（中文+生僻字嵌入）
- [x] R4 前端代码相对 041b7d6 零改动（git diff 空）→ 前端字体逻辑不变，首轮 dev/prod 15/15 已证；dev 此刻 woff2 400 是 host deploy build 污染共享 .next 的 hash 漂移（lessons #141），非字体问题
- [x] R5 `9d010c1` commit+push → 重新 `prod ssh-deploy`（清 426MB）→ **prod 前端 15/15 + 合同 PDF smoke 64KB %PDF + 5 容器 healthy** → restart dev 重建 → **dev 前端 15/15 + 合同 PDF smoke 通过**。回归闭环 ✅ lessons #292 沉淀
- **二期可选**：ttf 移出 public（防 HTTP 暴露 16MB）+ next.config `outputFileTracingIncludes` 让 standalone 带上——本次紧急修复不动部署链路

---

## 合同签署链路双修：确认签署无反应 + dev 二维码指向 localhost (2026-06-13)
> 用户测合同 PDF 链路时发现（非字体任务引入）：① prod 扫码进签署页但「确认签署」无任何反应 ② dev 二维码指向 localhost 手机微信扫不到。

**问题2 根因（prod P1）**：`sign/order/[orderId]/page.tsx` + `sign/[id]/page.tsx` 的 `<form onSubmit={form.handleSubmit(onSubmit)}>` **只传 onValid 缺 onInvalid**。校验失败（「与学员关系」parentRelation 必填未选，`promotion.ts:111`）时 RHF 静默——onSubmit 不跑、按钮不进 loading、无 toast；且 RHF 默认 shouldFocusError 只聚焦原生 input，而 parentRelation 是 Radix Select、签名是 canvas（均 setValue 非 register）无法被聚焦，错误红字又在页面上方，用户在底部点按钮 = 完全无反馈。
**问题1 根因（dev）**：`agreement-list-card.tsx:32` 二维码 URL 用 `window.location.origin` → dev 即 localhost:20300，手机扫不到本机（prod=ems.ben-le.cn 正常）。

### 修复（举一反三：两个签署页同病一起修）
- [x] ① 两个签署页 `handleSubmit(onSubmit, onInvalid)`：onInvalid 按 fieldOrder 取首个错误 → toast 该错误文案 + `getElementById(firstKey).scrollIntoView` + focus
- [x] ② 给非原生控件加滚动锚点：SelectTrigger `id="parentRelation"` + 电子签名 CardContent `id="signatureData"`
- [x] ③ `agreement-list-card.tsx` base 改 `process.env.NEXT_PUBLIC_APP_URL || window.location.origin`；`docker-compose.dev.yml` 注入 `NEXT_PUBLIC_APP_URL=https://ems-dev-claude.ben-le.net`（prod 不设 → fallback origin 零影响）
- [x] ④ tsc 0 错 + `verify-sign-feedback-dev.mjs` **7/7 全绿**（待签署页渲染 / 空表单点确认弹 toast / 未误提交 / 签名绘制 / 漏选关系精确 toast / 自动滚动到字段 / 漏填未提交）
- [x] ⑤ **工程坑**：compose `environment` 改动必须 `compose up -d` 重建容器（`docker restart` 只重启进程用旧配置，NEXT_PUBLIC build-time env 注入不进 client）→ `./deploy.sh dev up` 重建后容器内 env 已注入 + client chunk 命中 1
- [x] ⑥ `85bad56` commit+push → `prod ssh-deploy`（清 440MB，6/6+健康门禁全过）→ prod 验证：onInvalid 修复 chunk 命中 2（独有文案「请完善必填项后再提交」已部署）。⚠️ **prod 当前 orderCount=0 / agreementCount=0**（迁移工程尚未迁入 order）无法真实订单端到端；问题2 纯前端逻辑已靠 dev 7/7 端到端 + prod 同 commit chunk 双证。
- **✅ 已澄清（RLS 误判纠正）**：「prod order=0」是裸 prisma 用 `ems_app` role 无 org context 被 RLS deny-by-default 过滤所致，**非真的没数据**；superuser(`ems_prod` rolbypassrls) 实查 **21524 单**，梁熙悦 order=`cmpxs1gdy1l1zxr00t2i0el8f` gender=2。教训：排查 prod 数据须用 superuser 绕 RLS，否则裸查询恒为 0 误导判断。

### 问题3（onInvalid 修复后浮现的真阻塞）：DB gender=2 卡 max(1) 校验，整单永远签不了
> 用户 prod 实测：onInvalid 修复生效后弹出 toast，但内容是英文 `Number must be less than or equal to 1`（studentGender 越界）。
**根因**：两签署页预填 `form.setValue("studentGender", student.gender)` 无范围守卫。该学员 DB `gender=2`（未知/未填），但 `signAgreementPublicSchema.studentGender = z.number().min(0).max(1)`（0女/1男）→ 预填 2 永远卡 max(1)；且性别下拉显示空、用户无从察觉与修改 → **整单永远无法签署**。被「确认签署无反应」（问题2）掩盖至今，问题2 修好才浮现。
- [x] ① 两页预填守卫：`if (student.gender === 0 || student.gender === 1)` 才 setValue（gender=2 等无效值不灌入 → optional 跳过）
- [x] ② `promotion.ts` studentGender min/max 加中文 message「性别取值无效」（防御英文 toast；举一反三：schema 唯一有数值范围的字段就此一处）
- [x] ③ `verify-sign-feedback-dev.mjs` 加 C 段：填全(选关系)漏签名 → toast「请签名」而非性别英文错误 → **dev 9/9 全绿**（含「gender=2 不再卡」「无性别越界错误」）
- [x] ④ `743ccf9` commit+push → `prod ssh-deploy`（清 440MB）→ **prod 端到端 9/9 全绿**（真实梁熙悦 gender=2 单 `cmpxs1gdy…`：空表单 toast / 漏选关系 toast+滚动 / 填全漏签名→「请签名」gender 不卡 / 无性别越界）+ gender 修复 chunk 命中 1。三问题全闭环 ✅
- **剩余**：完整「签名→提交成功→生成合同 PDF」未自动跑（避免改 prod 21524 真实单之一）；校验链路已全通（含合同 PDF 字体修复 #292），请用户在 prod 重新签署走完最后一步确认生成合同。

### 问题4（Codex 二次复审）：gender 守卫丢失有效女学员性别 → 改编码转码
> 上一轮「守卫 gender∈{0,1}」是错的：DB gender=2 不是脏值而是「女」（DB/全系统编码 1男2女），守卫把女学员性别丢了。
**根因**：两套性别编码并存——DB/全系统 `1男2女`（schemas/student.ts、学生列表/详情/lead）vs 签署表单 `0女1男`（promotion.ts + Agreement 快照 + 合同 PDF agreement-pdf.service.ts:172 自洽）。预填 setValue 直接灌 DB 值 → 女(2)越界卡、男(1)仅数值巧合碰对。已确认签署侧 studentGender **只进 Agreement 快照不写回 student.gender**（agreement-generator.ts:219 仅写 mobile）→ 签署侧编码不动，仅修预填。
- [x] ① 两页预填改编码转码：`gender===1→表单1(男), ===2→表单0(女), 0/null 不预填`
- [x] ② 性别 SelectTrigger 加 `id="studentGender"` 便于验证预填
- [x] ③ verify 加断言「DB gender=2(女)→预填女」→ **dev 10/10 全绿**
- [x] ④ `5ec7ef6` commit+push → prod ssh-deploy（清 440MB）→ **prod 端到端 10/10 全绿**（梁熙悦 gender=2 → 预填「女」+ 全链路 toast/滚动/不卡）+ lessons #293 更新。Codex 二次复审闭环 ✅

---

## #294 字体排版细节打磨（leading / tracking / slashed-zero）—— Phase 1 规划中

> 用户要求用 taste-skill 的 `redesign-existing-projects` + `minimalist-ui` 做三项微观打磨：行高 leading、标题字间距 tracking、数字场景 slashed-zero。两 skill 已加载，CJK-aware 是本次核心约束（两 skill 的字距/字号建议偏拉丁/编辑体，绝不可让中文渲染变差）。

### 勘查结论（已取证）
- 设计系统成熟：globals.css 单一令牌源，品牌色/WCAG/圆角/阴影齐备；body 已全局 `font-variant-numeric: tabular-nums`；`tabular-nums` 散布 73 处、`font-mono` 90 处、`tracking-` 仅 4 处、`leading-` 15 处、`slashed-zero` **0 处**。
- **⚠️ 根因级发现（fontkit 实测）**：`src/app/fonts/` 的 Nunito 子集（每个 16KB，与 @fontsource 原始分发字节相同）GSUB 特性仅 `calt ccmp dnom frac liga numr kern mark mkmk`——**缺 `tnum` 且缺 `zero`**；Noto Sans SC 子集仅 CJK 特性（vert/palt/kern…）也无 tnum/zero。
  - 后果①：全站 `tabular-nums`（73 处 + body）对 Nunito 数字是**空操作**——金额/报表"等宽对齐"是潜伏假象。
  - 后果②：slashed-zero 在 sans 字体上**无法实现**。
  - 注：编号/ID 走 `font-mono`（系统等宽栈 SF Mono 点心零 / Consolas 斜杠零）已天然区分 0/O，订单号场景实质已有 disambiguation。

### 三轨方案
- **Track 1 行高 leading（纯 CSS · 零风险 · CJK-aware）**：大号数字/标题收紧（home-header h1 / donut text-3xl / stat-card text-2xl → leading-tight/none）；中文长文本放宽（CardDescription / EmptyState.description / callout / hint → leading-relaxed ~1.6）。落点在共享组件层，一改全站。
- **Track 2 标题字距 tracking（纯 CSS · 低风险 · CJK-vs-Latin 分治）**：大号纯拉丁数字 KPI → tracking-tight 给"分量感"；CardTitle 现 `tracking-tight` 对中文标题略挤，评估回退 normal；小号 uppercase 拉丁标签 → tracking-wide（本系统中文标签多，适用面窄，按需）。
- **Track 3 slashed-zero（需先补字体地基 · gating 决策）**：
  - A 治本·重建 Nunito 子集：恢复 `tnum` + 注入 `zero`（同字形零文字视觉变化，顺带修复 73 处 tabular-nums 真生效 + 解锁 slashed-zero）。需字体构建（pyftsubset 或改用保留特性的 variable woff2，机制执行时定）。
  - B 数字场景走等宽栈：定义显式 `--font-mono`，需区分/对齐处加 `font-mono`（系统 mono 原生 tabular + 区分零）。零新资产；但数字视觉变 mono，不修复 sans 正文数字对齐。
  - C 本轮跳过 slashed-zero，只交付 Track 1+2，字体地基单列后续项。

### ⚠️ 关键修正（源头证伪 Option A）
- fontkit 实测**上游完整 Nunito[wght].ttf**：特性 `aalt calt case ccmp dnom frac liga numr onum ordn salt sinf ss01 ss02 subs sups kern mark mkmk`——**本身就无 `tnum`、无 `zero`**（非 @fontsource 剥除，Nunito 设计上没有）。
- 故 Option A（重建 Nunito 子集恢复特性）**物理不可行**；73 处 tabular-nums 用 Nunito 是**永久无解空操作**。
- 候选实测：JetBrains Mono(zero✅, 等宽天然对齐) / IBM Plex Sans(zero✅, tnum❌) / Geist(tnum✅, zero❌)。唯 **JBMono 同时满足斜杠零+真对齐**。
- 工具链已验证：`subset-font`(harfbuzzjs wasm，无 native 编译) 把上游 JBMono subset→woff2 **保留 `zero`**，ASCII+财务符号 28.3KB（可再 drop cv##/ss## 减重）。

### ✅ 用户最终决策（2026-06-13）
- 范围：**Track 1 + 2 + 3 全做**
- Track 3 机制：**A′ 自托 JetBrains Mono**
- 应用广度：**所有数字含 KPI 大号**（编号/ID + 金额/报表 + 首页 KPI/达成率/百分比 统一 mono+tabular+slashed-zero）

### 执行清单
- [x] ① 构建 JBMono 子集：`scripts/build-numeric-font.mjs`（pin JBMono v2.304 variable → subset-font instance wght 400/500/600/700 → subset ASCII+¥€£ → woff2，各 ~19KB，fontkit 复检全含 `zero`）
- [x] ② `layout.tsx`：新增 JBMono `localFont`（`--font-jetbrains-mono`，display swap）；Nunito/NotoSC 不动
- [x] ③ `globals.css`：`@theme` 加 `--font-mono: var(--font-jetbrains-mono), ui-monospace, …, "Noto Sans SC", monospace`（CJK 兜底）；`@utility tabular { font-family:var(--font-mono); font-variant-numeric:tabular-nums slashed-zero }`；base 加 `.font-mono{ font-variant-numeric:slashed-zero }`（90 处编号自动斜杠零）；body 全局 tabular-nums 保留作无害默认（注释已修正为 no-op 真相）
- [x] ④ 数字场景接通：72 处 className `tabular-nums` → `tabular`（22 文件，精准 node 脚本排除 3 个 PDF service 的 CSS 属性 + layout 注释）；KPI 大号 stat-card/donut/home-header 补 leading/tracking
- [x] ⑤ Track 1 leading：CardTitle/Dialog/SheetTitle `leading-none`→`leading-tight`（多行中文标题防挤）；CardDescription/Dialog/SheetDescription/EmptyState.desc/Callout 加 `leading-relaxed`；KPI 数字 `leading-tight/none`
- [x] ⑥ Track 2 tracking：三个 Title `tracking-tight`→`tracking-normal`（CJK-aware 去负字距）；KPI 纯拉丁数字 stat-card/donut 加 `tracking-tight`
- [x] ⑦ 验证全绿：tsc 0 错 + next build「Compiled successfully 15.7s」+ 容器重建 healthy + `verify-numeric-typography-dev.mjs` 全绿（font 链/4 face loaded/.tabular 计算样式/font-mono 斜杠零/**slashed-zero 像素铁证 off≠on**/KPI 字距 -0.6px）+ glyph 矢量证 default=点心零·zero=斜杠零 + 前后对比图(O/0 可区分·列对齐) + 真实 finance/home 页截图无破坏
- [x] ⑧ `subset-font@^2.5.0` 登记 devDependencies（纯 JS/wasm，10 依赖，alpine 安全，仅手动 regen 用）；`.cache/` 入 gitignore；临时 spike 依赖(geist/@fontsource-variable) 仅在 node_modules 未入 package.json

### 关键修正记录
- ⚠️ 二次证伪：JBMono 默认零是**点心零**(3 轮廓·dot)，`zero` 特性才是**斜杠零**(slash)。CSS `slashed-zero`→触发 `zero`→斜杠，正确。首版小缩略图误判"无斜杠"，放大矢量轮廓 + 像素 diff 双重证实。
- ⚠️ subset sweep 第一版 sed 因路径含括号失败（实为侥幸——否则会把 PDF service 的 `font-variant-numeric: tabular-nums` 误改成非法 CSS）；改 node 精准令牌替换 + 仅 .tsx。

## 总部(dept=100)员工纳入迁移编排器 — 02e 一次性工具 ETL 化为 02h_hq_staff (2026-06-14)
**根因**：总部 dept=100 是 org 根(非校区)，装不进 migrate-campus 的 `--dept=N` 校区模型；总部岗位**零业务引用**，不会被任何校区主链的业务并集捞入（`02_users` 的 superAdminIds 仅反推角色、不加 idSet）；补迁靠**游离在编排器外**的一次性 `02e_emit_hq_admins_sql.ts` → 第二轮从头重迁没人记得跑 → dev Phase C 全量后**总部 8 个在职员工漏迁**（探查实证）。
**决策（用户 2026-06-14）**：仅迁在职 15 人；离职 4 人不迁（含 `newobject`/`admin123` 垃圾号 + 2 个零业务引用离职号——总部岗位无历史归属引用，与 `02_users` 离职口径不同）。
**落地**：
- [x] 新建 `02h_hq_staff.ts`：02e 逻辑 ETL 化（Prisma + dry-run/apply/prod/pg_dump/runInTx/idmap 全套门禁）；固定 `deptId=100` 覆盖（不调 getCampusConfig、禁传 --dept）；角色 super_admin/campus_admin 按旧库原值；主校区斗门珠峰；挂全部 HQ 直营校区；密码 `$2a$` 原样
- [x] **幂等自愈优于一次性**：已存在账号也补挂当前全部直营校区(upsert) → 支持 `--depts` 子集/增量迁校区后再跑自愈
- [x] `migrate-all.ts` 主链后收口段：`!sweepOnly && apply` 时自动 spawn 02h（prod 透传 --skip-backup 复用主链快照）+ 计划预览加收口说明 + 失败给单独补跑命令
- [x] `02e` 注释标注已被 02h 取代（保留作应急 SQL 生成）
- [x] `migrate-legacy/README.md` 目录表 + DAG 加总部收口说明
- [x] **dev 验证**：dry-run 15 候选/9 直营校区门禁绿 → apply 新建 8+复用 7 → 幂等重跑 新建 0/复用 15 → 漏迁清零(7→15) → tsc 0 错
- [x] lessons #301 沉淀（编排器外一次性工具=重迁漏数据高发区 + 零业务引用/非校区归属盲区 + 幂等自愈）
- [x] **Codex stop-time 二修（同名离职账号误映射）**：首版 `findFirst({username})` 不限 deletedAt → 在职员工可能被复用到同名离职号上（补 super_admin/校区但仍软删态）。修：username 兜底只查 `deletedAt:null` + idmap 命中也 findUnique 确认在职。dev 核查未踩中（0 例），prod 前已修。lessons #301 补记
**prod**：无需单独补——已重置成 seed 态，Phase D 全量迁移会自动含 02h 收口。
✅ 工具加固 + dev 验证完成（含 Codex 二修）

## Phase D — prod 外科式重置 + 新镜像全量重迁 (2026-06-15)
**背景**：Phase D 首跑（旧镜像）迁到 dept=117 时 `06c_classrooms` 抛「未查到教室」中止；盘查发现**旧库阿里云 RDS 只读镜像正在被生产实时同步刷新**（教室表清空→重灌的中间窗口）。已迁 114/113/115/116 是旧镜像，继续迁 117+ 用新镜像 = 半库两套快照混迁 → 必须整库重置、用同一稳定快照从头迁。详见 lessons #303。
**镜像稳定性确认**：连读两次 `00e_legacy_snapshot` 数值完全一致（教室 132 / 学生 23686 / 订单 22306 / 班级 1917 / 考勤 427120 / 员工 376）= 同步完成；`00d` 15 校区教室数全 >0（与 dev 历史逐一吻合，合计 126）→ 镜像已冻结，可开迁。
**外科式重置（保 9671 学校字典，不用 db-reset 因其清字典+wipe 七牛）**：
- [x] ① pg_dump 全库安全备份 → `/opt/ems/backups/ems-before-remigrate-newmirror-20260615-094843.sql.gz`（14M）
- [x] ② `pg_dump --data-only -t school_dicts` 导出活字典 9671 行 → VPS `/tmp/dicts_live.sql`
- [x] ③ `prisma migrate reset --force --skip-seed`（删全表 + 重跑全部 migration）
- [x] ④ `ALTER ROLE ems_app PASSWORD`（reset 后 role 重建，幂等同步）
- [x] ⑤ `seed-prod.cjs` 重建基线（HQ org + 6 角色 + admin + 12 课程级别 + 11 优惠政策 + 课程目录 4 分类/2 课程/18 SKU/48 期模板 + 3 系统配置）；admin 密码用 `.env.test.local` 的 `ADMIN_PASS` base64 非交互注入（不擅改密码逻辑）
- [x] ⑥ `psql < dicts dump` 灌回 9671 字典（COPY 9671 / count 9671）；七牛/Meili/Redis 不碰
- [x] ⑦ 清本地 prod idmap：`rm _idmap/*.prod*.json`（54 个，含 catalog `06_products.prod.json`）；dev 182 个保留 → 重置三件套齐
- [x] ⑧ 核对干净态：00c 经隧道 students=0 / campuses=0 / orgs=1 / users=1 / **school_dicts=9671** ✅
**重迁**：
- [x] `--list --apply --prod` 前置守卫预演：15 校区 minSchoolHits / 别名表 / SchoolDict 就绪全过，零写入
- [x] 后台启动 `migrate-all --apply --prod`（任务 bbx7opy2v）：114 建 catalog（--include-products）+ 整库 pg_dump → 15 校区主链 → 02h 总部收口 → 借读 sweep
- [x] ✅ **迁移完成**（任务 bbx7opy2v exit 0）：15/15 校区 ok（113 最大 4629s/77min）+ 02h 总部收口（新建 8+复用 7=15 在职，UserCampus 135）+ 借读 sweep（15 dept×3 阶段）
- [x] **verify phase1~8 全绿（8/0）** + `p3_tenant_isolation --dept=122` RLS 加盟隔离 PASS（双向不可见，探针回滚）
- [x] **最终快照**：org 6（HQ 直营+5 加盟）/ campus 15（直营 9+加盟 6）/ users 361 / students 23552 / orders 21497 / payments 21497 / classes 1874 / classrooms 123 / attendances 378421 / **school_dicts 9671 保留** ✅
- [x] lessons #302（隧道单事务超时→30min + 量大分批）+ #303（镜像迁移期变动 + 外科式重置保字典）沉淀
**隧道**：本地 `ssh -L 15432:127.0.0.1:21432`（后台 bm29b6nb0）；`PROD_DIRECT_URL` 存 gitignored `.prod-tunnel.env` 不入库不入历史
✅ **Phase D 完成**：prod 已用稳定新镜像从头干净重迁 + 全验证通过；累积代码改动（02h/migrate-all/etl/02e/README/lessons/todo）**待用户确认后提交**

---

## 【规划中·待批准】迁移：欠费在读学员清理（剩余课时<扣课时）2026-06-16

### 根因
- 运行时两条规则：① 入班守卫 `enrollStudents`：匹配期 `periodHours-consumedHours ≥ class.deduct` 才能入班；② 点名扣课时后 `periodHours-consumedHours < deduct` 自动退班（status 1→2）。
- 迁移链 08b 无条件建 `ClassStudent(status=1)`；08f 回填 `consumedHours`。两者都未施加上述守卫 → 产生「在读但剩余课时<扣课时」的脏成员。
- **附带发现（运行时 bug）**：点名路径 `schedule-attendance.ts:34` 调 detach helper 未传 `excludePeriodId`，触发期被自己数进 otherActive → 自动退班**休眠失效**（退费/转期路径正确传了，无此问题）。

### dev 量化（prod 镜像）
- 在读班级成员 19778；有关联期 13191；无关联期 6587（spu637 占位/rolling 未匹配，**不在范围**）。
- 违反不变量（有期且 max 剩余<扣课时）10166，全为 `剩余≤0`：
  - 已结课班 status=3：**10052**（上完课正常耗尽，无「下次上课」）
  - 开课中班 status=1/2：**114**（真正「不够下次点名却仍在班」）

### 方案（推荐）
- 新增阶段 `08g_detach_underfunded_class_students.ts`，挂在 08f 之后。
- 范围：本校区**未结课**班级（status≠3）的 `ClassStudent(status=1)`，其全部关联 active 期（classId=本班/未退/订单5,10）max 剩余<class.deduct 且 deduct>0 → 置 status=2。
- 不动 `OrderItemPeriod.classId`/`consumedHours`（与运行时 detach 一致，保留历史）；无关联期成员不碰（与运行时一致）。
- 幂等 + 单事务 + 零静默（worklist 列出每条退课）；编排器 migrate-campus/migrate-all/sweep 挂载 + verify 脚本。
- prod 存量一次性修复（约 114 条 active 违规）。

### 待用户决策
- [ ] Q1 退课范围：仅未结课班(114) / 含已结课(10166)
- [ ] Q2 是否同时修运行时点名自动退班 bug（否则日常点名会复发）

### ✅ dev 落地完成（2026-06-16）— 待用户批准 prod
**决策**：Q1=仅未结课班(114) · Q2=迁移+运行时一并修。
**5 处改动**：
1. `src/services/schedule-attendance.ts`：重写 checkAndDetachIfPeriodLow——按「所有在班期 max 剩余 < 扣课时」判退班（修漏传 excludePeriodId 的休眠 bug），与入班守卫同一不变量；去掉对 detach helper 的复用（其语义只适退费/转期）。
2. 新增 `scripts/migrate-legacy/08g_detach_underfunded_class_students.ts`：未结课班在读成员全部在班期 max 剩余<扣课时 → status 1→2；不动期 classId/consumedHours；幂等+单事务+worklist 留档。
3. `migrate-campus.ts`：PHASES 末尾挂 08g（deps=[08a]，数组序保证在 08f 后）。
4. `migrate-all.ts`：sweep 段后加 08g 全量幂等收尾（兜跨校区借读补入成员）。
5. 新增 `scripts/verify-migrate-phase8g.ts`：断言未结课班零欠费在读成员 + 正向样本。

**dev 验证全绿**：
- tsc 0 错。
- 08g 逐校区 dry-run 合计 **114**，与独立 SQL 量化(active=100+14)逐字吻合；apply 后全局未结课班违规 **归零**（仅剩 status=3 已结课 10052，按决策保留）。
- verify-migrate-phase8g 15 校区全过；幂等重跑=0。
- 运行时集成测试 verify-runtime-detach-dev **5/5**（场景A耗尽退班+consumedHours同步 / 场景B充足不误退），测试数据已清理。
- 回归：phase8 verify 113=19/0、121/122 全过（08g 改 status 零计数影响）。114 的 3 项偏差是 dev 既有漂移（早前删过 2 已结课班，与本次无关，那些表本次不写）。

**待办 prod（需用户批准）**：① deploy.sh 部署运行时修复（app 重建）② 逐校区 `08g --prod --apply`（隧道+pg_dump）清理 prod 存量约 114 active 违规。

### 🔴 Codex stop-time 修复（口径假绿，2026-06-16）
**问题**：08g/verify/运行时 detape 初版用 `status IN (5,10)`，但 08f 回填用 `IN (5,10,20)`（含已对账 20）→ status=20 已对账耗尽期漏判，verify 同口径 → 假绿。dev 全是 10 没暴露，prod 经财务对账有 20 会复发。
**修复**：08g + verify-8g + `schedule-attendance.ts` 运行时 detach 三处对齐 `[5,10,20]`（= 已收钱课时可用集，与全站 paidOrderCount 一致）。
**证据**：tsc 0 错；运行时集成测试加场景 C(status=20 耗尽→退)+D(status=10 耗尽+status=20 有课时→不误退) → **9/9 全绿**；08g/verify dev 抽查无回归。
**遗留待审批**：enrollStudents / 候选学生查询 / 退费转期 detach helper 仍用窄 [5,10]（触及入班资格+money 流），建议同口径统一，待用户批。lessons #309 沉淀。

### ✅ 遗留口径统一完成（用户批准，2026-06-16）
抽 `src/lib/order-status.ts` 常量 `ACTIVE_PAID_ORDER_STATUSES=[5,10,20]`，统一 class-membership 家族 4 处：
- `class.service.ts` enrollStudents
- `student.service.ts` 候选学生查询
- `lib/class-student-helpers.ts` 退费/转期 detach helper
- `schedule-attendance.ts` 运行时 detach（内联 [5,10,20] 改用常量）
保留 [5,10]：`finance-payment`(payment.status 不同域) + `report-finance-revenue:171`(未对账收入，财务有意区分)。
**证据**：tsc 0 错；集成测试扩到 6 场景 A-F **12/12**（E 证入班接受 status=20、F 证 helper 对 status=20 期保留不误退）；08g/phase8 verify 122 无回归；零残留。lessons #309 已更新。

### ✅ prod 上线完成（2026-06-16）
- **Part 1 运行时修复**：`deploy.sh prod ssh-deploy` 部署成功，5 重健康门禁全过（HTTP 200 + prisma 真实查询 + 30s 日志窗口清白），无 pending migration，种子幂等无变更。
- **Part 2 数据清理**：08g 逐校区 prod apply（dept113 触发整库 pg_dump 快照 `premig_08g_..._d113_2026-06-17`，其余 --skip-backup 复用），**共退课 115 名**（与 dry-run 预览一致；已结课耗尽学员按决策保留）。
- **prod verify**：verify-migrate-phase8g 15 校区**全绿 0 失败**，未结课班零欠费在读成员。
- commit e9f0173 → push。

### 🔴 Codex stop-time 二修（退费/转期 helper 漏看剩余课时，2026-06-16）
**问题**：`detachStudentFromClassIfNoActivePeriod` 用 `count` 只过滤 refundedAt/订单状态，**不看 periodHours-consumedHours**，已耗尽期被当 active → 退费/转期后留下「在读却不够下次点名」欠费成员（文档注释写了 remaining>0 但代码没实现）。
**修复**：改 findMany 取 periodHours/consumedHours + 查班级 deduct，按「有任一期剩余 ≥ deduct（够下次点名）才保留」判定——与运行时 detach/08g/入班守卫统一不变量。deduct<=0 退化为「有未退期即保留」。
**证据**：tsc 0 错；集成测试加场景 G（退一期+另期已耗尽→应退）→ 7 场景 A-G **13/13**；F（另期有课时→保留）无回归。
**部署**：prod 数据已由 08g 清理干净（此 helper 修复为防未来退费/转期复发），仅需 code 重新部署。
