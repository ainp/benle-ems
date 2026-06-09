# P6 第三校区调研 — 斗门井岸 113（大直营·规模验证）

> 主线决策（2026-05-31）：摘大直营·斗门井岸 113 作为第三个调研校区。
> 目标：补齐迁移工具链**唯一未验证的「大规模性能」维度**，让工具达到「任意规模校区可信一键迁」。
> 已迁参照：珠峰 114（直营/中规模 1956单）、武汉 122（加盟/小规模 439单）。
> 原则保留：旧库只读 / prod 写需授权 / ~~班级排课考勤不迁~~（Phase 8 已补迁）/ 改代码先获批。

## 一、为什么是井岸 113（选型依据）

| 维度 | 井岸 113 | 调研价值 |
|---|---|---|
| 规模 | **~5357 单 / ~1922 生**（旧库最大直营校区） | ⭐ 唯一能压测**大规模性能**（分批/进度/事务大小/idmap 规模） |
| 形态 | 直营（franchise=0，挂 HQ） | 复用珠峰模板，结构同构 |
| 城市 | 珠海（与珠峰同城） | 学校字典已有 710+ 校，B 类成本极低 |
| 产品 | 待探查（预期全在 HQ 全局目录） | 若全局命中 → B1 复用，零新增产品工作 |

**形态矩阵现状**：直营/加盟、价格双档、多租户 RLS、学校新城市、产品归属均已覆盖；
**仅剩「大规模性能」未验**。井岸是补这一格、且 B 类成本最低的最优样本。

## 二、第一步：只读探查（旧库严格只读）

新建 `_explore/00f_explore_jingan113.ts`，确认（全部只读 MySQL）：

1. **校区元信息**：`system_dept(113)` name / franchise（须 = 0，否则与「直营」假设矛盾）。
2. **规模**：学生数、有学校名学生数、订单数、订单项数、支付数、`student_class_hour` 课时账户数 + 课时余额合计。
3. **产品引用闭环**：井岸 439/5357 单引用的 distinct SPU 是否**全部命中**已迁全局目录（决定 B1 复用是否成立）。
4. **价格档参考**：抽样成交价 vs 标准价，粗判 priceTier（珠峰=2 优惠档；井岸预期同档，需证据）。
5. **学校命中预估**：井岸学生学校脏名命中现有珠海 SchoolDict 的比例 → 定 `minSchoolHits` 门禁。

### 探查结论（2026-05-31，`00f_explore_jingan113.ts` 只读实测）

> ⚠️ **统计口径严格对齐正式迁移脚本**（Codex stop-time 反馈修正）：学生走 `student_info` 主表存在且 `si.deleted=0`（对齐 03_students，非 link 口径）；订单/项带 `deleted=0 AND tenant_id=1`（对齐 05_orders，标「源量」——迁入还会跳过无学生整单/虚拟项）；课时按 `tenant_id=1 AND deleted=0 AND student_id IN(待迁学生)`（对齐 06m，按学生非 dept_id）。

| 项 | 井岸 113 实测（对齐口径） | 珠峰 114 对照 | 判断 |
|---|---|---|---|
| 校区 | 斗门井岸校区 / franchise=**0 直营** / parent=100 | 直营 | ✅ 符合大直营假设 |
| 学生(待迁) | **5240**（有学校脏名上限 5162，**命中数≠此值，待实测**） | 1081 | ⭐ 同城高命中可期 |
| 订单(源量) | **5405**（已付 4562 / 未付 843，迁入跳无学生整单后更少） | 1956(迁入) | ⭐ 大规模 |
| 订单项(源量) | **12681**（迁入跳定金/补差价虚拟项后更少） | 2429(迁入) | ⭐ 压测主战场 |
| 课时账户 | **10705**（余额 95945 / 2068 生 / item 命中 78.8%） | 1945 | ⭐ 5.5 倍，事务/idmap 压测 |
| distinct SPU | 40（课程类全落在已迁全局 83 SPU 内） | — | ✅ B1 复用，零新增产品 |
| 学校脏名形态 | 珠海大写缩写（ZHBJZXXX/ZHDMQSYXX…）+ ZW/QS 噪声 | **完全同构** | ✅ 珠海字典直接复用 |
| 学校复核覆盖 | 高频 8 校 6 已在 reviewed 表，缺 2（龙溪小学/井岸三小） | — | ✅ 仅少量增量复核 |
| 成交价 | 英文戏剧标价 309800(¥3098) 与珠峰同套 | ¥3098 | priceTier 沿用 2（已拍板） |

**核心结论**：
- ✅ **B 类成本极低**：产品零新增（B1 复用全局目录）、学校仅需补几所井岸特有校（斗门同城，6/8 高频已覆盖）。
- ⭐ **大规模名副其实**：订单项源 12681 / 课时 10705 是珠峰 5 倍 → 编排器单事务大小、idmap json 体积、内存/耗时是本轮**真正要压测产出**的东西（P6.5）。
- ⚠️ **学校命中数 ≠ 有校名数**：5162 是"有学校脏名"上限；`minSchoolHits` 门禁判的是"经别名表+字典匹配成功"数，须 P6.3 跑 03b 草稿 / dev dry-run 实测后才能定准（config 门禁现为保守占位 3000，待回调）。
- ⚠️ 注：40 distinct SPU 中 7 个（683/686/687/690/694/695/713）未在 Course idmap——预判为定金/补差价虚拟 SPU（690=「定金100元」已证），按 lessons #214 在 05_orders 合理跳过，不影响；正式登记前再核实其余 6 个 name。

## 三、待决策点（探查后提方案获批）

- **决策 A：priceTier**（1 标准 / 2 优惠）——✅ 用户拍板沿用 2（与珠峰同城同标价 ¥3098）。
- **决策 B：minSchoolHits 门禁**——✅ 定 **3400**（00g 投影实测命中 3724 减 ~9% margin，参武汉 460→420 逻辑）。
- **决策 C：学校别名复核增量**——✅ 用户终审完成（见下 §三-bis）。

### 三-bis、P6.3 学校别名复核结论（2026-05-31，用户终审）

> 关键发现：**珠峰 reviewed.csv 是金矿**——井岸/珠峰同属斗门同区、生源同校，珠峰 51 条已复核映射直接作权威基底，且修正了草稿 subseq 误配（ZHDMQSYXX 草稿猜「井岸西埔新徽实验学校」错，珠峰确认「实验小学」；ZHDFXX 草稿猜「中山大学附属小学」错，珠峰确认「东风小学」）。

**基础设施补齐**：dev SchoolDict 曾被重置清空 → 用 `_sql/gen_zhuhai_schooldict_dump.sql` 从 prod 镜像珠海 707 校进 dev（照搬武汉 `gen_wuhan_schooldict_dump.sql` 模式）。

**reviewed.d113.csv = 88 条**，三层构成：
- 珠峰基底 51（权威，用户历史已复核）+ d113-exact 17（0.90+ 精确方法自动安全层）= 68 → 命中 3077（70.2%）
- 用户终审增量第一批 12：龙溪→龙西（同拼音同镇，332 生）+ 斗门同区高置信批（博雅小学/实验中学/新环/斗门镇中心/横山/城南/井岸二小/德恒/六乡×2/金茂）→ 命中 3636（83.0%）
- 用户终审增量第二批 8：A 档斗门首拼（五山/新徽实验/南门/白石/马山）+ B 档模糊跨区用户确认（立才香洲/大赤坎/小濠涌）→ **命中 3724（85.0%）**

**剩余未匹配 659**：噪声 206（ZW 141/幼儿园 34/QS 31 正确丢弃）+ 低频不可解码长尾（QZXX 75/ZHXQXX 22/上峰小学 17/字典无对应），保持 null 投产后校管补。

**只读投影工具**：`_explore/00g_project_school_hits_d113.ts`——复刻 03_students 匹配逻辑（pickSchool+aliasMap+dict fail-fast），不触发全链即算命中数，解耦 P6.3 与 P6.4（dev 全链需 01/02 idmap）。全命中字典 = true（无误配，03 fail-fast 不会拦）。

## 四、实施路线（探查 + 决策后）

| 阶段 | 内容 | 状态 |
|---|---|---|
| P6.1 只读探查 | `00f_explore_jingan113.ts` 拿全维度真实数字 | ✅ 完成 |
| P6.2 登记 config | `campus-config.ts` 加 113 一条（决策 A/B 落定）| ✅ 完成（tier=2 / gate=3400）|
| P6.3 B 类准备 | 学校别名复核增量（reviewed.d113 88 条，命中 85%）；产品确认 B1 复用 | ✅ 完成 |
| P6.4 dev 全链 | `migrate-campus.ts --dept=113 --apply`（dev 先验，**重点观测耗时/内存/分批**）| ✅ 完成（见 §四-bis）|
| P6.5 性能加固 | 若大规模暴露超时/事务过大 → 编排器分批 + 进度日志（风险表对策落地）| ✅ 完成（dev 未触墙，**prod 隧道触墙→05_orders 分批落地**，见 §四-quater）|
| P6.6 prod 实跑 | 开隧道 + pg_dump 兜底 + 一键 apply + 验收 | ✅ 完成（见 §四-quater）|
| P6.7 收尾 | 验收报告 + 形态矩阵收敛结论 + lessons 沉淀 | ✅ 完成（见 §四-quater + §六）|

### 四-bis、P6.4 dev 全链性能验证结论（2026-05-31）

> dev 起始态 = app 种子（被重置，非迁移数据）→ 113 大数据为全新 INSERT，正是压测对象。

**性能数据（10 阶段逐阶段计时 + ps 采样内存峰值）：**

| 阶段 | 数据量 | 耗时 |
|---|---|---|
| 01_org_campus | 1 org/campus | 0.6s |
| 02_users | 62 用户 | 1.1s |
| 03_students | 5240 生 + 学校匹配 | 16.4s |
| 04_marketing | Lead5238/Follow4659/Visit1625 ≈11.5k | 11.0s |
| 05_referrals | 1465 | 1.6s |
| 06_products | 342 SKU（幽灵自愈重建）| 1.6s |
| 06c_classrooms | 24 | 0.6s |
| **05_orders** | **5360单/11669项/11628期/7551合同** | **61.1s（峰值单事务）** |
| 06_payments | 5360 Payment | 9.6s |
| 06m_class_hours | 10705 课时 | 9.1s |
| **整链** | 全 113 | **~113s（1.9min）/ 内存峰值 224.5MB** |

**独立 DB 对账（不依赖脚本日志，直接查库）：** 学生 5240 / 订单 5360 / 订单项 11669 / 课时账户 10705 / 余额合计 95945（==旧库）/ **有学校学生 3724（与 00g 投影分毫不差，证投影工具忠实）**。

**核心结论**：单事务万级规模（11669 项 + 11628 期 + 7551 合同 / 61s）完成**无超时无 OOM**，内存仅 224MB → **性能墙未触及，P6.5 分批加固当前规模非必需**（61s 单事务对维护窗口一次性迁移可接受；未来更大校区或追求更稳再议）。

**附带健壮性修复（用户批准）**：06_products 4 处 `idmap.get→update` 在 on-disk idmap 指向已消失行（dev 重置/prod 硬删）时崩溃。引入 `aliveById` 幽灵防御：idmap 命中先验行存在，不在则回退 create 重建 + 重指 idmap。**与 lessons #217 正交**（#217 护已存在归档行运营态；幽灵是行已消失必须重建）。软删行 deletedAt 仍在→findUnique 命中→仍走 update 保护。修复后**重跑自愈陈旧 idmap**（实证 13 类/34 课/342 SKU 全重建）。tsc 0 错。

### 四-ter、P6.4 暴露的次要文案 bug（✅ 已清理 2026-06-01）

~~02_users / 04_marketing / 05_referrals 等脚本运行时日志硬编码「斗门珠峰」（如 `斗门珠峰 campusId=...`「归属校验：全部 campusId=斗门珠峰」），实际是 113 井岸校区——数据正确仅文案误导。~~ **已修复**：CampusConfig 新增 `campusName` **校区维度**字段（114=斗门珠峰 / 122=武汉中南 / 113=斗门井岸），与 org 维度的 `orgShortName` 正交——直营 113/114 共用 org「总部」但校区名不同，故不能复用 orgShortName（否则日志显示「总部 campusId=」反更误导）。02/04/05 共 9 处运行时 log/throw 改 `cfg.campusName`（05_referrals 补 import+cfg）；06_products 价格门禁 throw 是平台级、改中性「平台目录无法正常定价」。注释类历史文档保留（描述脚本为 114 设计的背景，零运行影响）。dev dry-run 实证：02/04/05 跑 --dept=113 日志全显示「斗门井岸」，运行时输出零硬编码残留。

**第九轮补完（Codex 拦截「清理不完整」2026-06-01）**：首轮只搜「斗门珠峰」字面量，漏了同语义其它写法。全量 grep（斗门/珠峰/井岸/武汉/中南 + dept 数字 + idmap 路径）补修：① 06_payments:89「珠峰:」→ cfg.campusName ② 02_users 两处硬编码「dept 114」（throw 双引号字符串 + 并集日志）→ dept ${DEPT}（throw 改模板字符串）③ **10 处 idmap save 日志硬编码 `_idmap/${phase}.${target}.json` 缺 dept 后缀**——迁 113 实际存 `.d113.json` 但日志说 `.json`，同样误导多校区；IdMapStore 新增 `fileName()`（复用 deptSuffix，含后缀）方法，全 10 处统一改用。banner() 已用 opts.deptId 动态无需改。dev dry-run 06_payments --dept=113 显示「斗门井岸: 待建 Payment 5360」。**教训：文案清理别只搜一个字面量——同一误导有多种写法（简称/dept号/路径），必须按语义全量 grep。**

### 四-quater、P6.5+P6.6 prod 实跑验收报告（2026-05-31）

> 经 SSH 隧道（本地 15432→VPS 21432）写 prod。隧道延迟揭穿了 §四-bis「分批非必需」结论的隐含前提（本地直连）。

**P6.5 分批化触发的真因（lessons #222）**：dev 本地 05_orders 单事务 61.1s，但**经隧道写 prod 撞 601.2s** Prisma 交互式事务 timeout（`Transaction not found...`），整事务干净回滚（无半迁移态，PG 侧 `idle_in_transaction/statement_timeout=0` 证明非 DB 限制，纯客户端 wall-clock 墙）。根因＝`语句数(~30000) × 隧道往返(~20ms)` 累积越墙。**修复**：抽 `migrateOneOrder` + 外层批循环（默认 BATCH=400），每批独立小事务 + 批内金额/RLS 门禁（仅覆盖本批 `batchCreatedIds`）+ 批后落 idmap（续跑接力）。dev 挪 idmap dry-run `--batch=1000` 6 批回归，数字与单事务版逐一相等（行为等价）。

**续跑安全性加固（Codex stop-time 拦截）**：分批引入了单事务版没有的 **commit/save 非原子间隙**——`idmap.save()` 在每批 commit 之后落盘，若进程在「commit 完成→save 完成」ms 级窗口崩溃（SIGKILL/OOM/断电），则 order 已落 DB 但 idmap 未落 → 续跑 `doneSnapshot` 不含它 → 重处理；order 靠 `findUnique(no)` 去重无碍，但 **OrderItem 无业务自然键** → 会重复建 item/period。**修复**：order 经 DB `no` 命中（=崩溃窗口续跑）时置 `existingOrder` → 重建前 `tx.orderItem.deleteMany({orderId})`，靠外键 `OrderItem.order=Cascade`（连带删 period）+ `Agreement.orderItemId=SetNull`（合同 loop findFirst 回填）达成干净幂等。

**下游保护（Codex 第二~五轮拦截，四轮迭代）**：deleteMany 默认「06m 未跑」由编排器顺序保证、但代码没校验——陈旧 idmap 重跑会经 `ClassHour.orderItemId=SetNull` 静默断链。① 第二轮加 skip-repair（downstream>0 只补 order idmap 跳过）；② 第三轮指出 skip-repair 留**半残 orderItem idmap**、06m 续跑打 null（保护虚假）→ 改 **fail-loud**；③ 第四轮指出 fail-loud 只覆盖「order 缺」、另一形态「order 在 item 缺」被 `doneSnapshot` 旁路 → 批循环前加 idmap **正向**自洽校验；④ 第五轮指出自洽校验**方向不对称**、漏「**orderItem 残留但父 order 缺**」（重处理删 item 后 update 撞 ghost #221）→ 加**反向**校验（每个 orderItem 条目的父 order 必在 doneSnapshot）。**终态**：批循环前双向自洽校验，order 缺/order 在 item 缺/item 在 order 缺三态全 fail-loud。**dev 五路径硬证**：order 缺+有下游→抛错退出码 1、order 缺+无下游→delete+recreate 幂等、order 在+item 缺→正向校验点名抛错、order 缺+item 残留→反向校验点名「项 564→父单旧id 392」抛错、健康 idmap 无误报，全计数含 chLinked 8400 不变。lessons #222 补「任何『A 蕴含 B』一致性校验都要连同『B 蕴含 A』一起验，单向必留对称漏洞」。

**编排器默认安全（Codex 第六轮拦截）**：原 `06_products` 在默认全链中、靠用户记得 `--skip=06_products` 才跳过——**危险默认**：下次迁别校区忘加 `--skip` 就会重跑 seed-owned catalog 覆盖 prod。**反转为 fail-safe**：复用 `PLATFORM_PHASES` 默认把平台级阶段并入 `effectiveSkip`（显式 `--skip` ∪ 平台默认跳过），仅 `--include-products` 显式纳入。dev 三场景实证：① 默认 9 阶段无 06_products + idmap 已落库下游不阻断；② `--include-products` 拉回 10 阶段；③ 临时移走 catalog idmap → 平台跳过告警 + 05_orders ⛔阻断 + 拒绝启动 + 精确提示 `--include-products`（`--list` 只读，跑完即恢复）。lessons #222 补「凡重跑会破坏单一真相源的阶段，默认值必须是『不执行』」。

**下游守卫别用代理键（Codex 第七轮拦截）**：existingOrder 恢复路径 `deleteMany orderItem` 会 cascade 删 OrderItemPeriod，但前六轮守卫只查 `class_hours.count`（order 级聚合代理键），**查不到 period 级运营态**（选班 classId/消耗 consumedHours/退费 refundedAt/教材收入/拆期/补满期）。反例：`class_hours==0` 但 period 已选班/消耗的单会被旧守卫放过 → 静默抹除运营态。**修复**：守卫升级为直接探测将被删对象本身——① class_hours ② OrderItemPeriod 纯运营态 OR ③ PeriodTransfer 引用，任一命中 fail-loud。dev 实证（`_explore/00m`）：`class_hours==0` 单造 `consumedHours=1` + 同删 order/orderItem idmap → dry-run 守卫识别「期运营态 1」+ 退出码 1 + 点名 order（旧守卫此场景必漏），跑完无条件还原。lessons #222 补「检查维度必须落在『将被删对象及其直接下游』而非聚合/事件表代理键」（#138 升级）。

**守卫脏态判据排除迁移写入字段（Codex 第八轮拦截）**：第七轮守卫一度含 `textbookRevenueRecognized:true`，但它非纯运营态——05_orders 建 period 时就按 `newStatus>=10 && textbookPaid>0` 预设 true。合法崩溃续跑的单正是刚迁的 status=10 单（recognized 恒 true），守卫会误把合法迁移态判为运营态 **fail-loud 误杀续跑**（dept 113 有 4544 单 status=10 大面积踩）。修复：移除该条件，剩 5 条件全是迁移恒默认值的纯运营字段；运营态的教材二次确认必伴随 consumedHours>0 已被覆盖、不漏。dev 双向实证：① `_explore/00n` recognized=true 合法续跑【不】被误杀、正常重建（退出码 0）；② `00m` 回归 consumedHours=1 仍 fail-loud。lessons #222 补「fail-loud 脏态判据 = 运营态字段 ∖ 迁移写入字段」。

**预飞排雷（prod 写前只读）**：
- ⚠️ **06_products 必须跳过**：catalog 已是 seed 单一真相源（git 461afb8 prod re-id 收敛）；category idmap 9/13 alive，legacy 65/66/67/68 已被 seed re-id → 重跑会建重复 category 污染 seed。**编排器已反转为默认跳过平台级阶段**（Codex 第六轮，fail-safe 默认 + tsc + --list 三场景验证），无需手动 `--skip`；catalog course/sku/goods 100% alive，05_orders 凭既有 idmap 正常映射。
- 02_users 18 个 username 冲突（珠峰/武汉共享员工）跳过——**未挂 113 UserCampus，留运营决策**（见下「遗留事项」）。

**执行（断点续跑 `--from=05_orders --skip=06_products`）**：

| 阶段 | 耗时 | 产出 | 门禁 |
|---|---|---|---|
| 05_orders（**14 批**）| 813.2s | order 5360 / item 11669 / period 11628 / agreement 7551 | 每批金额不变量 0 违例 + RLS 5360/5360 ✅ |
| 06_payments | 174.5s | Payment 5360 / Deposit 47（¥23407.02）| price==payPrice 0 违例 + RLS ✅ |
| 06m_class_hours | 178.8s | ClassHour 10705 | **periodRemains 95945 == 旧库** + RLS 10705/10705 ✅ |

06m 单事务 10705 语句 178.8s 跑过（~20ms/语句 × 10705 ≈ 214s 预估准，未触墙，无需分批——印证「触墙＝语句数×延迟」判据）。prod 整库 pg_dump 备份 `premig_05_orders_d113_2026-06-01_083704.sql.gz`（2.4M）。

**独立验收探针交叉核对（`_explore/00i_prod_verify_113.ts`，不依赖脚本日志直查库）：**

| 指标 | 基线 | 预期 | prod 实测 | 判定 |
|---|---|---|---|---|
| orders | 2340 | 7700 | **7700** | ✅ |
| items | 3165 | 14834 | **14834** | ✅ |
| periods | 3164 | 14792 | **14792** | ✅ |
| class_hours | 2931 | 13636 | **13636** | ✅ |
| students | 7143 | 7143 | **7143** | ✅（01-06c 已迁）|
| 金额不变量违例 | — | 0 | **全局 0 / 113 0** | ✅ |
| 113 状态分布 | — | {0:816,10:4544} | **一致** | ✅ |
| 113 periodRemains | — | 95945 | **95945** | ✅ |

**agreements 净增 7334（非 7551）已查实为良性**（`_explore/00j_agreement_dup_check.ts`）：113 legacy 7577 合同仅 7358 distinct agreement_no，**113 内部** 142 个号复用在 219 行（同号多签）；**与 114/122 跨校区撞号 = 0**（珠峰/武汉合同零覆盖无损坏）。迁移 `findFirst({agreementNo})` 把同号折叠为后写覆盖，与 114/122 同一代码、行为一致，agreement_no 作自然键去重是正确语义。

**遗留事项（留运营决策，非阻断）**：
1. **18 个共享员工 username 冲突**：02_users 跳过未建 → 这些员工未挂 113 UserCampus 关联。若需他们在系统里看到/操作井岸数据，运营需在后台给对应账号补「斗门井岸」校区授权。
2. ~~**班级/排课/考勤未迁**（既定范围）~~ → **Phase 8（2026-06）已补迁**（dept=113 prod 上线，08a-08f）。
3. **次要文案 bug**（§四-ter）：脚本日志硬编码「斗门珠峰」，低优先单独清理。

## 五、预期风险与对策（来自 plan_migration_toolkit §7）

- **大规模性能**（5357单/万级课时）：单事务可能过大/超时 → 编排器分批 + 进度日志（P6.5，**本轮重点产出**）。
- **idmap 规模**：5357 单的 idmap json 体积 → 观测内存与读写耗时。
- ~~**班级排课不迁**~~ → **Phase 8（2026-06）已补迁**：斗门井岸 dept=113 教务层 prod 上线（班级544/排课8254/考勤118897），见 plan_p8_teaching.md。
- **学校命中**：同城增量，预期高命中，门禁按实测设。

## 六、收敛判据 ✅ 已达成（2026-05-31）

井岸 113 prod 跑通 + 验收全绿 → **形态矩阵全覆盖**：

| 维度 | 覆盖样本 | 状态 |
|---|---|---|
| 直营 × 中规模 | 珠峰 114（1956 单）| ✅ |
| 加盟 × 小规模 | 武汉 122（439 单）| ✅ |
| **直营 × 大规模** | **井岸 113（5360 单 / 11669 项 / 10705 课时）** | ✅ 本轮补齐 |
| 多租户 RLS 隔离 | 三校区均带 organizationId + 批内 RLS 门禁 | ✅ |
| 学校字典新城市 | 武汉（武汉字典）/ 珠海（707 校） | ✅ |
| 产品归属 | 复用全局目录（B1）/ 独立 | ✅ |
| **大规模性能（隧道）** | **05_orders 分批 14×400 越 600s 墙（lessons #222）** | ✅ 本轮补齐 |

**→ 「一步到位迁移工具」调研正式收敛**。工具链已在直营/加盟 × 中/大规模 × 单/多租户 × 本地/隧道全象限验证，达到「任意规模校区可信一键迁」。进入「挑时间正式批量投产」阶段。

**后续横向补全（独立立项，非本主线阻断）**：
- ~~**家长表 memberUser 迁移**（全校区 memberUserId 回填）~~ → ✅ dev 完成，见 §七。
- ~~次要文案 bug 清理~~ → ✅ 已清理（Codex 第九轮，见 §四-ter）。
- ~~18 个共享员工 username 冲突的 UserCampus 授权~~ → ✅ dev 完成（17 共享员工，admin 排除），见 §七。

---

## 七、横向补全 A/B（2026-06-01，dev + prod 已上线 ✅）

> 用户点单「完善 家长 memberUser + 共享员工 UserCampus」。Phase 1 调研 → 方案评审 → 用户拍板（17 个全补挂 / 一次性 admin 脚本 / 先 dev 全验再上 prod）→ Phase 2 实现 + dev 验证。

### 七-A、家长 memberUser 迁移（`07_members.ts`）

**调研（`_explore/00o`）**：旧库 `member_user`（21124 条），学生→家长键 = `student_info.user_id`。三校区已迁 7149 学生 **100% 有 user_id**，去重 6116 distinct 家长（114→948/122→746/113→4448）。`MemberUser` 新库**全局表无 RLS**（探查证：30 家长跨校区有娃）。字段 mobile(100%/旧UNIQUE)/nickname(96%)/name(96%)/sex/status 可迁；**无微信 openid**（旧库无→留 null 待小程序自动绑）；**password 新库无字段**（家长走微信）→丢弃。

**实现要点**：
- 编排：按 `--dept=N` 各跑一次，**member idmap 全局无后缀**（复用 06_products 范式：构造 `IdMapStore` 不传 deptId）→ 跨校区共享家长第二/三次 idmap 命中复用、天然全局去重；student idmap 按当前 dept 构造，只回填本校区。**零改 etl.ts**。
- 幂等/播种语义（Codex stop-time 加固）：账号**仅 create 一次写字段**；idmap 命中 / mobile 兜底复用一律**只补映射、绝不回写**（账号迁移后归家长自维护，重跑回写会覆盖家长资料/既有账号）。`_explore/00q` 双向验证不覆盖。
- 回填用 `updateMany` 按 member 分组（多娃一次 + 容错 dev 漂移失效 id；prod 应 0 漂移）。
- 门禁：全局表无 RLS → 归属断言（本 dept 有效家长学生 memberUserId 全非空 + 指向本次 member 集合，双向）。

**dev 验证全绿**：顺序 apply 114(建947)→122(建746)→113(**新建4418/已存在跳过30**=跨校区共享被全局 idmap 命中、只补映射不回写!) → 全局 `member_users` **6111**；重跑 113 **新建0/已存在跳过4448**（幂等不回写）；113 真实回填 5240 student、distinct member 4448、多娃共享同 member（龚梓桐 7 娃）。114/122 student idmap 在 dev 已全漂移（实存 0）→ updateMany 容错跳过，**113 是 dev 完整端到端验证**（最近迁、不漂移）。

### 七-B、共享员工补挂 UserCampus（`07b_link_shared_staff_campus.ts`）

**调研（`_explore/00p`）**：plan「18 个 username 冲突」= **17 个跨校区共享员工**（teacher/sales，账号已被珠峰 114 迁移建、手机号 username）+ 1 个 seed admin。根因：02_users 按校区独立 idmap(.dN)，N 跑时这些 username 已被别校区占用 → `findFirst(username)` 撞 → 跳过保护未挂 N UserCampus。

**实现要点（纯收尾，只新增 UserCampus）**：
- 判据用**纯旧库 idSet 交集**（N idSet ∩ 其余已迁校区 idSet by 旧 id），不依赖易漂移的 idmap；username 须手机号（排除 admin）；新库 `findFirst(username)` 取现有账号 id。
- 不建账号、不改字段、不碰角色（共享员工全局角色别校区已建，teacher/sales 跨校区同义）；幂等 upsert；门禁 `linkedCount===candidates.length`。

**dev 验证全绿**：候选精确识别 **17 个**（与 00p 一致）+ 门禁 17 全挂 + 幂等（dev 漂移使已挂→显示「已挂 17」，验证幂等路径）。prod 一次性迁移干净：17 个 username 单条 user 挂 114 → 07b 将新挂 113（campus_cnt 1→2），预期显示「新挂 17」。

### 七-C、prod 实跑验收报告（2026-06-01，免密隧道 15432→21432）

> 经 SSH 隧道写 prod。`07_members --dept=114→122→113 --prod --apply` 串行（全局 idmap 累积）+ `07b --dept=113 --prod --apply`，4 步各自 pg_dump 备份门禁。

**apply 落库**（与 dev 预测一致）：

| 步骤 | MemberUser | Student 回填 | 备份快照 |
|---|---|---|---|
| 114 珠峰 | 建 947 | 1080（1 悬挂跳过） | `premig_07_members_d114_…060244.sql.gz`（4.7M） |
| 122 中南 | 建 746 | 822（idmap 漂移 1，updateMany 容错跳过，门禁仍绿） | `premig_07_members_d122_…060328.sql.gz`（4.7M） |
| 113 井岸 | **建 4418 / 已存在跳过 30** | 5240 | `premig_07_members_d113_…060405.sql.gz`（4.8M） |
| 07b 113 | — | 共享员工**新挂 17** UserCampus | `premig_07b_shared_staff_d113_…060734.sql.gz`（5.0M） |

**独立只读验收探针**（`_explore/00r_verify_member_prod.ts`，直查库不依赖脚本日志）：

| 项 | 期望 | prod 实测 | 判定 |
|---|---|---|---|
| A MemberUser 总数 | 6111（947+746+4418） | **6111** | ✅ |
| B Student 回填总数 | 7142（1080+822+5240） | **7142**（珠峰 1080/中南 822/井岸 5240） | ✅ |
| C 17 共享员工 | 含井岸 113 且 ≥2 校区 | **17/17** | ✅ |
| D 跨 ≥2 校区家长 | 30（==STEP3 去重跳过） | **30**（distinct 家长 6111 == member 总数，无孤儿，完全自洽） | ✅ |

跨校区去重硬证据：113 apply「已存在跳过 30」即 30 个家长在 114/122 已建被全局 idmap 命中、**create-only 不回写**；验收 D 独立复核 student 跨 ≥2 校区家长数 == 30，两路对齐。**横向补全 A/B 全量上线，prod 验收 4/4 全绿。**
