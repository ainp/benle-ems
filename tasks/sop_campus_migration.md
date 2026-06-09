# 斗门珠峰校区迁移 SOP + 前置设置 Checklist

> 迁移驱动开发第二遍「正式施工」操作手册。第一遍探路已完成(摸清学校别名/价格双档/RLS 分表/角色反推/课程笛卡尔展开/前置设置缺口)。本文档把"应该做的"全部清单化,逐项可打勾,确保干净重迁不再边做边补。
>
> **配套文档**:`tasks/plan_data_migration.md`(旧库结构/字段映射全集)、`docs/cron-catalog.md`。

---

## 0. 铁律(任何步骤都不得违反)

- 🔒 **旧库严格只读**:阿里云深圳 RDS 镜像,严禁任何 INSERT/UPDATE/DELETE/DDL。凭证 = 本地 `.env.development.local` 的 `LEGACY_DB_*`(host/port/user/password/name)。
- 🔒 **`db-reset` 碰不到旧库**:它只在 VPS 容器里重置新系统(PG/七牛/Meili/Redis),读的是远程 env,不读写本地 `.env.development.local` → **旧库读取凭证天然安全**。重置前请人工再确认本地 `LEGACY_DB_*` 仍在(见 §3 步骤 0)。
- 🔒 **prod 写操作前必有 pg_dump 备份**:`db-reset` 步骤 1/7 自动备份到 `/opt/ems/backups/ems-before-reset-<ts>.sql.gz`;迁移脚本 `--prod --apply` 时 `ensureProdBackup` 也会强制备份。
- 🔒 **改代码/改结构必先提方案获批**。本 SOP 中标 **【决策点】** 的条目需用户拍板后才实施。

---

## 1. 重来的整体顺序(关键:前置设置必须先于重迁)

```
①【决策点】定课程+SKU 规整方案(§4)  ← 当前卡点,必须先定
        │
②  把"可脚本化的前置设置"写进迁移脚本 / "需人工 UI 的"列成清单(§5)
        │
③  ./deploy.sh prod db-reset   ← 清空 prod + 重跑 migration + seed(§3)
        │
④  清本地 prod idmap:  rm scripts/migrate-legacy/_idmap/*.prod.json   ← 易漏!
        │
⑤  人工 UI 配置前置设置(§5 标"人工"的项)
        │
⑥  开隧道 + 设 PROD_DIRECT_URL,按序 dry-run→apply 重迁 01~06(§6)
        │
⑦  每层 verify-*.mjs --prod 验收(§6)
        │
⑧  继续 Phase 5 交易 → 6 课时 → 7 教务(第二遍新增层)
```

> ⚠️ **不能跳过 ① 直接 reset**:课程结构是订单/排课的共同上游,结构没定就重迁,Phase 5 订单又会指向脏 Course,等于白迁。

---

## 2. 重置范围与影响(执行 `db-reset` 前必读)

`./deploy.sh prod db-reset`(deploy.sh:516) 的 7 步:

| 步骤 | 动作 | 影响 |
|---|---|---|
| 1/7 | pg_dump 备份 | ✅ 安全网,自动 |
| 2/7 | 七牛 bucket dry-run 列对象数 | 只读 |
| 3/7 | `prisma migrate reset --force --skip-seed` | **删全表 + 重跑全部 migration** |
| (3.5) | 重设 `ems_app` LOGIN 密码 | RLS 非 superuser 连接(lessons #211) |
| 4/7 | 七牛 wipe(输 `WIPE-QINIU` 二次确认) | **清空附件**;迁移不迁附件,影响小 |
| 5/7 | Meili 删全部索引 | 重置后需重建搜索索引 |
| 6/7 | Redis FLUSHDB | 清 BullMQ 队列 + repeat scheduler |
| 6.5 | docker cp 本地最新 seed 进容器 | 防 lessons #212 用旧 seed |
| 7/7 | 跑 `seed-prod.cjs`(需输 admin 密码) | **建种子,见下** |

**seed-prod 会建(与迁移有重叠,必须对齐)**:
- HQ 总部 `Organization`(code=HQ) → 迁移 01 用 `upsert by code=HQ`,**幂等不冲突** ✅
- 6 个 RBAC 角色 + admin 账号 → 迁移 02 用 username 冲突跳过保护,**不冲突** ✅
- 12 个课程级别(`ClassLevel`,班级分级,非 Course) → 与迁移课程无关 ✅
- **7 条种子 `DiscountPolicy`(优惠政策)** → ⚠️ **【对齐点】**:这是默认招新政策骨架,但 `valueB`(优惠档金额)/续费阶梯/续费门槛仍需人工补(见 §5)。重迁不动它,人工在 UI 补档。

---

## 3. 重置执行步骤(prod)

```bash
# 步骤 0:确认旧库只读凭证仍在(重置前自检,确保重迁时能连旧库)
grep -E '^LEGACY_DB_(HOST|PORT|USER|PASSWORD|NAME)=' .env.development.local
# → 应输出 5 行;缺任一行则停止,先补回再继续

# 步骤 1:执行重置(交互式:输 YES → WIPE-QINIU → admin 密码 ×2)
./deploy.sh prod db-reset

# 步骤 2:清本地 prod idmap(易漏!旧 cuid 已被 reset 删除,残留会让幂等逻辑拿失效 id 报错)
rm -f scripts/migrate-legacy/_idmap/*.prod.json

# 步骤 3(可选):重置 dev 同步干净,便于 dev 先验证全链
./deploy.sh dev db-reset && rm -f scripts/migrate-legacy/_idmap/*.dev.json
```

---

## 4. 【决策点 A】课程 + SKU 规整方案 ★当前卡点★

### 4.1 问题(第一遍探路查实)

旧芋道 mall 的 `product_spu` = **逻辑课程 × 年 × 季 的笛卡尔展开**:
- 旧库稳定逻辑维度是 `student_class_hour.root_category_id`(=65 常规课);`course_id` 实际就是 spu.id,是"逻辑课程在某年某季的实例"。
- 第一遍一对一硬迁 → 84 个 Course,其中「英文戏剧课程」散成 **32 条**几乎重复记录(中文戏剧 5、NLP 夏令营 5)。去年季后实际只有 **34 个逻辑课程**。
- 新系统设计意图相反:`Course` = 纯逻辑课程,年/季落在 `Class.season/seasonYear`(排课) + `OrderItemPeriod.season/seasonYear`(下单选期)。字段已就绪。

### 4.2 合并可行性(已验证不丢信息)

- `OrderItem` 有 `courseName/skuName/period/seasonTag` **快照** → 历史订单展示不依赖 Course 是否合并。
- `OrderItemPeriod.season/seasonYear` + `Class.season/seasonYear` → 年/季有归宿。
- 旧 `student_class_hour` 自带 `season_tag/season_year` → 迁课时时直接填入期。

### 4.3 推荐方案:两段式聚合(类比学校别名 CSV)

**Course 层**:聚合键 = `(categoryId, normalize(name))`,`normalize` 去掉年(20XX/XX年)+季(寒春夏暑秋冬)+草稿后缀(下架/初始样板/测试)。84 → ~34 门干净逻辑课程。
- 第一段:脚本生成 `course_merge_draft.csv`(spu_id → 逻辑课程名 + season + year + 建议归并组),**人工复核**。
- 第二段:06_products 改造,读复核后的 `course_merge_reviewed.csv`,按逻辑课程建 Course,写 `idmap.spu→合并后Course` + 旁路记录 `spu→(season,year)` 供 Phase 5/6 用。

**SKU 层【子决策 A2,需你定粒度】**:同一逻辑课程下,各年季 spu 的 sku(课时包)如何处理?
- **方案 A2-a(推荐,稳)**:SKU 仍按旧 sku 一对一迁,挂到合并后的 Course 下,用 `seasonality` + 期模板表达季节。优点:`OrderItem.skuId` 仍能精确指向历史规格,Phase 5 零返工;缺点:一门课下 SKU 仍偏多(但课程列表已干净,这是次要的)。
- **方案 A2-b(激进,净)**:SKU 也按 `period` 去重成"规格"(40/80/160 课时),年季完全由期模板/订单期承载。优点:SKU 也干净;缺点:`OrderItem.skuId` 要做映射,Phase 5 复杂度上升,且不同年季同课时数但价格不同的 sku 会丢历史价差。

> **建议**:Course 层先合并(直接解决"列表脏"的痛点),SKU 层走 A2-a(稳),把 A2-b 留到 Phase 5 看真实订单引用后再评估是否值得。**待你确认聚合粒度 + A2-a/b。**

### 4.4 测试数据污染说明

dev 库混入 55 条种子/E2E 课程(中国舞/游泳课/`__E2E_*`/`actpay_*`);**prod reset 后只跑迁移,无此污染**。dev 验证时按 idmap 过滤即可,不影响 prod。

---

## 5. 前置设置 Checklist

> 标 **[人工]** = 必须在系统 UI 配置;**[脚本]** = 迁移脚本自动建;**[半]** = 脚本建骨架 + 人工补。

### 5.0 关键认知修正（2026-05-29 Phase 5 探查后）★

第一遍探路把「优惠政策(#6/#7/#8)」列为"漏了订单就对不上账"的致命项。**Phase 5 探查（`07b_explore_settings.ts`）推翻了这个判断**：

- 旧库订单优惠的真实构成（`trade_order_item` 非零计数）：
  - `combination_discount_price`(组合优惠) 7585 单、`code_discount_price`(优惠码) 7889 单、`adjust_discount_price`(调价) 11426 单、`wallet_discount_price`(钱包→定金) 6095 单、`material_discount_price`(教材减免) 5488 单。
  - `concession_discount_price`(课程优惠券) = **0 单**、`coupon_price` = **0 单**。
- 新系统 `DiscountPolicy`（招新/续费/员工子女/二胎优惠政策）是**重构新引入的业务规则**，旧库的 concession/coupon 从未启用 → 没有对应历史数据。
- **历史订单优惠 = `OrderItem` 字段快照直接迁数字，不靠 DiscountPolicy 重算** → 因此 **#6/#7/#8 缺失不影响历史订单对账**，它们只影响「新系统投产后销售新下单」时能否享受优惠。

**于是前置设置分两层**：

- **迁移前置（reset 前/中必须就绪，否则历史数据迁不进或迁错）**：#4 课程结构（✅已做）。其余 #2/#3/#11/#12/#13 是脚本自带的迁移阶段，本就在 01~06 流程里。
- **投产前置（历史迁移不依赖，新系统接受新下单前配好即可）**：#6 valueB、#7 续费阶梯/门槛、#8 SKU isAnnualPlan、#10 SystemConfig。

### 5.1 清单

| # | 设置项 | 类型 | 层级 | 配法 / 落点 | 状态 |
|---|---|---|---|---|---|
| 1 | 学校字典 SchoolDict | [人工] | 迁移前置 | 系统设置→学校字典→Excel 导入(珠海+武汉,885 条) | ✅ 已做 |
| 2 | HQ 总部 + 斗门珠峰校区(`priceTier=2`) | [脚本] | 迁移阶段 | 01_org_campus(dept 114) | 重迁 |
| 3 | 用户/角色 RBAC + 多校区 | [脚本] | 迁移阶段 | 02_users(角色业务反推) | 重迁 |
| 4 | **课程结构(规整后)** | [脚本] | 迁移前置 | 06 改造(§4) | ✅ 已做(dev 验证) |
| 5 | 教材 Goods + 双档价 | [半] | 迁移阶段 | 06 建 Goods;人工核 priceB | ⚠️ 半做(投产前核 priceB) |
| 9 | **教室 Classroom** | [脚本] | 迁移阶段 | **新增 06.5_classrooms.ts**(见 5.2) | 🔄 改判：可脚本化 |
| 11 | 学生 + 详情 + 学校关联 | [脚本] | 迁移阶段 | 03_students(school_alias_reviewed.csv) | 重迁 |
| 12 | 营销 Lead/FollowUp/Visit | [脚本] | 迁移阶段 | 04_marketing | 重迁 |
| 13 | 转介绍 Referral | [脚本] | 迁移阶段 | 05_referrals | 重迁 |
| 6 | 优惠政策 valueB 优惠档 | [人工] | **投产前置** | 见 5.3①(不阻塞历史迁移) | 投产前配 |
| 7 | 优惠政策 续费阶梯 / 续费门槛 | [人工] | **投产前置** | 见 5.3②(不阻塞历史迁移) | 投产前配 |
| 8 | SKU `isAnnualPlan` 勾选 | [人工] | **投产前置** | 见 5.3③(不阻塞历史迁移) | 投产前配 |
| 10 | 系统配置 SystemConfig(销售月目标) | [人工] | **投产前置** | 见 5.3④ | 投产前配 |

**真正的迁移前置只有 #4 课程结构（已做）**；#9 教室改判为可脚本化（与 06 同批）；#6/#7/#8/#10 降级为投产前置。

### 5.2 #9 教室脚本化方案（新增 06.5_classrooms.ts）

旧 `classes_classroom_info`（132 间，珠峰 dept_id=114 有 8 间）与新 `Classroom` 字段几乎 1:1：

| 旧 classes_classroom_info | 新 Classroom | 备注 |
|---|---|---|
| name | name | 直迁 |
| alias | alias | 直迁 |
| type (tinyint) | type (Int?) | 直迁 |
| sort | sort | 直迁 |
| dept_id | campusId | 经 idmap.dept → campusId（仅迁 114） |
| max_student | maxStudent | 直迁 |
| max_student_child | maxStudentChild | 直迁 |
| max_occupancy | maxOccupancy | 直迁 |
| proportion (decimal 面积) | proportion (Float?) | 直迁 |
| status (tinyint) | status (1=空闲/2=使用中) | ⚠️ 写脚本时探查旧 status 枚举确认映射，默认非禁用→1 |

- 依赖：01_org_campus 的 idmap.dept[114] → campusId。
- 幂等：idmap 新增 `classroom` 命名空间（旧 id → 新 cuid）；DB 自然键兜底 `(campusId,name)`。
- 仅迁 dept_id=114（与本轮单校区范围一致）。
- 排课（classes_schedule）暂不在 01~06 范围，教室先迁好作为排课前置。

### 5.3 投产前置详细配法（历史迁移完成后、销售开始新下单前）

> 这些是业务规则，**数值由业务方拍板**；下方给出 UI 操作落点。参考 MEMORY「优惠政策 v2」。

**① #6 招新政策 valueB 优惠档**
- 落点：系统设置 → 优惠政策。seed 已建招新政策（`businessType='new'`），但只有 A 档 `value`，B 档 `valueB` 为空。
- 斗门珠峰 `priceTier=2` → 走 B 档 → valueB 空则优惠为 0（与「SKU 未配优惠档」同款 fallback，lessons #103）。
- 操作：逐条招新政策补 `valueB`（B 档减免金额/比例）。数值待业务方给。

**② #7 续费阶梯 + 续费门槛**
- 续费门槛卡（仅 super_admin）：SystemConfig，默认 rolling=40 / seasonal=30 课时累计（同 CourseCategory）→ 达标即享续费优惠。确认或调整门槛。
- 续费 Tab：创建 `type=3` 续费阶梯政策（多档 minHours，命中取 minHours 最大者）。数值待业务方给。

**③ #8 SKU isAnnualPlan 勾选**
- 落点：商品管理 → 课程 SKU。`scope=1` 招新优惠按 `sku.isAnnualPlan` 判定（非旧的 period>=160 硬编码）。
- 操作：给候选「全年/年度」SKU 勾 isAnnualPlan，否则 scope=1 招新优惠对这些 SKU 失效。
- 辅助：`/api/admin/backfill-sku-annual-plan`（dry-run 默认）可批量扫候选。

**④ #10 SystemConfig**
- 销售月目标：`/api/admin/system-configs/sales-month-target`（三级 fallback：个人>全局>硬兜底 ¥50000）。
- 续费门槛 k-v（见 ②）。

---

## 6. 重迁执行(reset + 前置设置就绪后)

```bash
# 开 SSH 隧道(prod PG)
ssh -f -N -o ExitOnForwardFailure=yes -L 15432:127.0.0.1:21432 -p 22 deploy@ems.ben-le.cn
# 解密 prod 凭证,组装 PROD_DIRECT_URL(勿写 shell history,用 read -s),设 export

# 按序:每个脚本先 dry-run(默认)看输出,再 --prod --apply
# 完整链 9 步(含 Phase 5)。06c/05_orders/06_payments 依赖前序 idmap,顺序不可乱。
for p in 01_org_campus 02_users 03_students 04_marketing 05_referrals 06_products 06c_classrooms 05_orders 06_payments; do
  npx tsx scripts/migrate-legacy/$p.ts --prod          # dry-run 预览
  # 人工确认 OK 后:
  npx tsx scripts/migrate-legacy/$p.ts --prod --apply  # 写库(ensureProdBackup 会再备份)
done

# 每层验收
for v in phase1-org-campus phase2-users phase3-students phase3b-marketing phase3c-referrals phase4-products phase5-orders phase5b-payments; do
  node scripts/verify-migrate-$v.mjs --prod
done
```

> 依赖链:02←01;03←02(+03b 别名 CSV);04/05_referrals←03;06_products←06b 合并 CSV;06c_classrooms←01;**05_orders←01/02/03/04/06_products**;**06_payments←01/03/05_orders**。顺序不可乱。
> 决策(2026-05-29):265 条疑似测试单 **(1) 原样钳制迁入**——prod 复用 dev 钳制逻辑(`textbookPaid=min(raw,payPrice)`),不加过滤开关。

---

## 7. 回滚预案

- **重迁中途出错**:迁移脚本单事务,dry-run 自动回滚;apply 出错事务回滚(脏数据不落库)。
- **整体回退到 reset 后干净态**:`rm _idmap/*.prod.json` 后重跑(脚本幂等)。
- **灾难回退到 reset 前**:用 `db-reset` 步骤 1/7 的备份 `ems-before-reset-<ts>.sql.gz` 恢复(`gunzip | docker exec -i postgres-claude psql`)。
- **旧库**:全程只读,无需回滚。

---

## 8. 待用户拍板事项汇总

- [x] **【决策点 A】课程聚合粒度**:已定 = `(分类 + 去年季课程名)` 聚合。两段式落地:`06b_build_course_merge.ts` 生成草稿 → `course_merge_reviewed.csv` 复核稿(34 门逻辑课程,`2023春测试` drop)。
- [x] **【子决策 A2】SKU 处理**:已定 = **A2-a**(SKU 一对一挂合并课,seasonality 区分形态)。
- [x] **06_products 改造 + dev dry-run 验证**(2026-05-29):Course 84→**34**、CourseSku 342、英文戏剧坍缩为 **1 门(270 SKU)**、seasonality `seasonal 305 / rolling 37`(`_Y`→rolling 修正生效)、价格门禁全绿。verify-phase4 已同步(MIN_COURSE 80→28 + 英文戏剧坍缩断言 + rolling 断言)。
- [x] **Codex 修复(lessons #213)**:① status 语义颠倒——product 用 mall 枚举(1上架/0下架/-1回收)与 system(0正常/1停用)相反,拆 `mapSpuStatus` + Course 组内 OR 聚合,修正后 Course 27 上架/7 下架。② 消费侧闭环——`getAllCoursesSimple` 的 skus 加 `where:{status:1}` + `buildCourseItems` 加下架守卫,下架 SKU 不再可被下单。tsc 0 错。
- [x] **(c) Phase 5 交易探查完成**(2026-05-29):`07_explore_orders.ts` + `07b_explore_settings.ts`。报告 `tasks/explore_phase5_orders.md`。四道鸿沟（状态机2值/拆期缺失/supervise占80%/退款几乎零数据）+ A~E 决策已定（A=offline+national_supervise、B=模板拆期兜底单期、C=0→0/10→10、D=钱包→Deposit、E=rolling 期 season=null）。
- [x] **(a) 前置设置细化完成**(2026-05-29):§5 重写。关键修正——#6/#7/#8 优惠政策非迁移阻塞项（历史订单优惠是 OrderItem 快照迁移、不靠 DiscountPolicy 重算；旧库 concession/coupon=0 单），降级为投产前置；#9 教室改判可脚本化（旧 classes_classroom_info↔新 Classroom 字段 1:1，新增 06.5_classrooms.ts 方案见 §5.2）。真正迁移前置只剩 #4 课程（已做）。
- [x] **(b1) dev 写脚本 + dry-run 验证完成**(2026-05-29)：三脚本全部 dev apply + 验证全绿——
  - `06c_classrooms.ts`：珠峰 8 间教室，status 统一空闲(1)；唯一性+数量断言通过。
  - `05_orders.ts`：Order 1901 / OrderItem 2429 / OrderItemPeriod 2428 / Agreement 1683；跳过 50 跨校区整单 + 278 定金/补差虚拟项（正确边界）；265 疑似测试单(pay_price=1分/调价乱填)钳制保不变量未丢项。`verify-migrate-phase5-orders.mjs` **14/0**。
  - `06_payments.ts`：Payment 1901(offline1551/wechat82/alipay13/null255) + Deposit 21(¥9100，钱包余额按学生汇总)。`verify-migrate-phase5b-payments.mjs` **16/0**。
  - 金额不变量 `period.tuition+textbookPaid==item.payPrice` 硬门禁 0 违例；季节口径 seasonal 有 season / rolling=null 0 违例；payments RLS 可见性门禁通过。
- [ ] **【新增决策点】265 疑似测试单 prod 是否过滤**：dev 已用钳制(`textbookPaid=min(raw,payPrice)`)保不变量、不丢项；这些是 pay_price=1分 + adjust 乱填的旧库测试/脏单。prod 重迁前你需定：**(1) 原样钳制迁入**（保留历史痕迹，但生产库会混入 265 条 1 分钱测试单）/ **(2) 迁移时按 `pay_price<=1元 且 status=10` 规则过滤剔除**（更干净，需我加过滤开关）。
- [x] **(b2) prod db-reset + 干净重迁全链完成**(2026-05-29)：
  - db-reset：用户执行，seed 建出 HQ(`hq_only`,id=cmpqrtnez...) + 6 角色 + admin + 12 字典 + 7 优惠政策骨架；备份 `ems-before-reset-20260529-051956.sql.gz`。
  - 全链 9 步 apply（01→02→03→04→05_referrals→06_products→06c_classrooms→05_orders→06_payments）：org 1 + 校区 1 + user 24(+admin) + student 1081 + lead 1081/follow 117/visit 726 + referral 379 + Course 34/SKU 342/Goods 1 + 教室 8 + **Order 1901/Item 2429/Period 2428/Agreement 1683** + **Payment 1901/Deposit 21(¥9100)**。
  - **8 验收全绿（94/0）**：phase1 13 / phase2 10 / phase3 9 / phase3b 12 / phase3c 5 / phase4 15 / phase5 14 / phase5b 16。
  - **现场修复 lessons #215**：01_org_campus 与 seed 对 HQ 双重定义冲突（shared vs hq_only）→ 改 01 让位于 seed（create 对齐 + update:{} 不覆盖）+ 同步 dev 库 + verify-phase1 断言。
  - 决策(1)原样钳制：265 疑似测试单(pay_price=1分)保留迁入，不变量仍成立。
- [ ] **(投产前置) 系统设置配置**（用户执行，§5.3）：① 招新政策 valueB 优惠档 ② 续费阶梯+门槛 ③ SKU isAnnualPlan 勾选 ④ SystemConfig 销售月目标 ⑤ 教材 priceB 双档价核对。等业务方给数值后逐项配。

---

## 9. 新校区一键迁移 SOP（产品化工具集 P1-P3，2026-05-30）

> §1-§8 是珠峰**首迁/重迁**手册（手工逐脚本）。本节是产品化后的**任意校区一键流程**——
> 珠峰案例已沉淀为模板，换校区只需「登记 config + 准备 B 类业务数据 + 一键编排」。
> 详细架构见 `tasks/plan_migration_toolkit.md`。

### 9.0 目录结构（P5 清理后）

```
scripts/migrate-legacy/
├── lib/etl.ts              成熟 ETL 框架（dry-run/idmap/RLS门禁/pg_dump/--dept/--skip-backup）
├── campus-config.ts        ★校区配置单一源（换校区先在此登记）
├── migrate-campus.ts       ★编排器（一键全链 dry-run→apply，--from 断点续跑，--list 预览）
├── p3_tenant_isolation.ts  加盟多租户跨租户隔离验证（恒回滚，零残留）
├── 01_org_campus … 06m_class_hours   10 个写库阶段（全部 --dept=N 参数化）
├── 03b_build_school_alias / 06b_build_course_merge   B 类业务数据 build 工具
├── 06d_archive_legacy_skus / 06j_cleanup_legacy_courses   产品目录一次性运维
├── _explore/   一次性探查脚本（结论已沉淀进 tasks/*.md，仅留追溯）
└── _deprecated/  旧 utils.ts 框架废稿 + run-all.sh（被 lib/etl + migrate-campus 取代）
```

### 9.1 三步走（A 类工具自动 / B 类业务数据人工）

```
①  登记校区 → campus-config.ts 加一条（deptId/priceTier/franchise/orgCode/orgName/city/...）
        │       旧库 franchise 必须与 config 一致，否则 01 阶段门禁拒绝
②  准备 B 类业务数据（每新校区一次性人工，工具无法自动生成）：
     · 学校别名：跑 03b_build_school_alias 生成该城市草稿 → 人工复核 → school_alias_reviewed.csv
     · 产品目录：06b 合并草稿 → 复核 → 路线 X 归档旧 SKU(06d) + 建在售目录；加盟产品归属决策
        │
③  一键编排（dev 先验，prod 后迁）：
     npx tsx scripts/migrate-legacy/migrate-campus.ts --dept=N --list          # 看计划
     npx tsx scripts/migrate-legacy/migrate-campus.ts --dept=N                 # dev 全链 dry-run
     npx tsx scripts/migrate-legacy/migrate-campus.ts --dept=N --apply         # dev 全链 apply（自喂 idmap）
     # 加盟校区：验隔离
     npx tsx scripts/migrate-legacy/p3_tenant_isolation.ts --dept=N            # 跨租户双向不可见断言
     # prod（开隧道 + 设 PROD_DIRECT_URL 后）
     npx tsx scripts/migrate-legacy/migrate-campus.ts --dept=N --prod --apply   # 首阶段自动 pg_dump，其余 --skip-backup
     # 中途失败修复后断点续跑：
     npx tsx scripts/migrate-legacy/migrate-campus.ts --dept=N --prod --apply --from=05_orders
```

### 9.2 编排器关键行为（避坑）

- **dry-run 链限制**：各阶段仅 `--apply` 落 idmap。全新校区跑 dry-run 时，下游依赖上游 idmap 未落库 → 编排器据 DAG **预检 idmap 文件存在性**，对这类阶段标「⏭ 待上游 apply」跳过（非失败）。故**全新校区的真正验证路径是 `--apply`**（apply 链逐阶段自喂 idmap）；dry-run 仅能验无依赖的根阶段（01/06_products）。
- **apply 预检拒绝**：`--from` 若跳过了尚未落库的上游依赖，编排器启动前直接拒绝（避免 pg_dump 后半途失败）。
- **单次 pg_dump**：prod+apply 仅首个执行阶段做整库快照，其余传 `--skip-backup`（pg_dump 整库，任一快照都是有效回滚点）。
- **idmap 隔离**：114 无后缀（兼容珠峰现有 + 53 verify 脚本）；其它校区 `.d<dept>` 后缀，互不覆盖。
- **班级/排课/考勤已迁（Phase 8）**：08a-08f 六阶段随编排器自动执行（接 06m 之后），全 15 校区 prod 上线；课时余额仍由 06m 作期初，08f 在其上回填班级关联 + 历史消耗。详见 plan_p8_teaching.md。

### 9.3 加盟多租户（与直营的唯一结构差异）

- 直营：挂总部 HQ org（`dataOwnership=hq_only`，01 让位于 seed 不覆盖）。
- 加盟：01 建**独立 org**（`type=franchise / dataOwnership=franchisee_only`），触发 RLS 跨租户隔离。
- 迁前/迁后用 `p3_tenant_isolation.ts` 验证：加盟数据与总部在 RLS 下**双向不可见**（探针法，恒回滚）。dev 已验 4 断言全绿（HQ 基线 1626 / 探针隔离）。

### 9.4 验收

- 编排器末尾自带**对账汇总**（各阶段 ok/fail/skipped + 耗时）+ 每阶段内置门禁（归属/唯一性/RLS 可见性/金额不变量/periodRemains 对账）。
- 深度验收仍可跑 `scripts/verify-migrate-phase*.mjs`（针对 114 prod 写死，新校区需按 `--dept` 参数化或新建对应 verify——属 P4 范畴）。
