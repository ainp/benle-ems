# 种子目录化方案（课程 + 优惠政策 + 续费门槛 + 月目标）

> 把用户在 prod 手工搭建的「课程目录 + 优惠政策」固化为可重置、可编辑、有文档的种子。
> 创建 2026-05-30。**✅ 已实现并 dev 验证通过**（prod 接线已就位，未来重建生效；当前 prod 有数据不重跑）。

## ✅ 完成状态（2026-05-30）
- 新建 `prisma/seed-data/`：index.cjs / course-catalog.cjs / discount-policies.cjs / system-configs.cjs / README.md
- 接线：seed.ts(createRequire) + seed-prod.cjs(require, 删旧占位政策) + deploy.sh(cmd_seed + db-reset 两处 scp -r seed-data)
- 验证全绿：离线 selfcheck 13 项 / dev `prisma migrate reset` 落库（2 课程 + 4+14 SKU + 48 期模板 + 7+4 政策 + 续费门槛 40/30 + 月目标 5000000 + 占位 36 SKU 共存 + 政策无重复=11）/ 二次幂等 totalPolicies=11 不翻倍 / tsc 0 错 / ems_app 真实连库 OK
- 沉淀 lessons #213


## 0. 已确认决策（AskUserQuestion 全部锁定）
1. 种子结构：**dev+prod 共享模块**（单一真相源）
2. 占位课程：**新增**真实课程，**保留**现有 18 占位课程及合成测试数据
3. 关联范围：课程分类 + 课程级别 + 续费门槛 + 月目标（**校区档位最终不动**，见 #6）
4. 数据来源：**以 prod 为准**，已 readonly 导出确切分值（见 §5）
5. 幂等：**语义固定 id**；当前 prod 不重复跑（已有数据），种子供 dev reset + 未来重建
6. 课程分类：**仅相关 4 类**；dev 校区档位：**保持全标准档**（不在 seed 改 priceTier）；月目标：**seed 默认值**

## 1. 现状（已核实）
- `prisma/seed.ts`（dev，1209 行）：HQ/角色/50 校区/用户 + 18 占位课程+36 SKU + 60+ 合成数据。**无** DiscountPolicy、**无**真实 rolling/seasonal 课程。
- `prisma/seed-prod.ts`（101 行）+ `seed-prod.cjs`（**手写 CJS**，注释「与 .ts 同步」「无 tsx 时回退」）：仅 HQ/角色/admin/级别字典。prod 用 `node seed-prod.cjs`，**不能 import TS**。
- `prisma/seed-class-levels.ts`：课程级别写 **`Dictionary(dictType=class_level)`**，dev seed.ts 已含同样 12 条 → 级别**无需新增模块**。
- deploy.sh：`cmd_seed`/`db-reset` 按 ENV 分叉；db-reset「6.5/7」docker cp 同步 `seed_files`（4 个：seed-prod.cjs/.ts、seed.ts、seed-class-levels.ts）覆盖镜像旧版（lessons #212）。
- 无 `seed-data/`、无规范文档 → 痛点 #4。

## 2. schema 真相（已核实）
- `course_categories`：id/name/parentId/sort/status/deletedAt，**全局无 orgId**。
- `courses`：id/name/categoryId/seasonTag/status/sort/deletedAt，**全局**。
- `course_skus`：price(标准档,可空)/priceB(优惠档,可空)/period/seasonality(`seasonal|rolling`)/`isAnnualPlan`/`renewalDiscountPolicyId`(→type=3政策, onDelete:Restrict)/kind/organizationId(null=HQ全局)/sort。
- `course_sku_period_templates`：seqNo/allowedSeasons(逗号)/periodHours/tuition(标准档)/tuitionB(优惠档)/textbookGoodsId/textbookPrice/textbookPriceB，`@@unique([skuId,seqNo])`。
- `discount_policies`：type(1固定/2特殊定价/3续费)/value(标准档)/valueB(优惠档,可空)/scope(1招新按isAnnualPlan/2续费)/applyTo(tuition/textbook/all)/businessType(new/renew)/needApproval/approverType/approverUserId/sort/status。
- `system_configs`：key(PK)/value。常量来自 `src/services/system-config.service.ts:SYSTEM_CONFIG_KEYS` → `renew_threshold_rolling`、`renew_threshold_seasonal`、`sales_month_target.default`；默认 40/30/`5_000_000`分。
- **prod 教材全部内联**（textbookGoodsId 全 null）→ **不需播种 Goods**。

## 3. 逻辑耦合（#1↔#2，正确编码要点）
- **续费 SKU → 续费政策**：8 个 multi-seasonal SKU 经 `renewalDiscountPolicyId` 精确绑定 4 条 type=3 政策（销售不可改）。映射见 §5。
- **isAnnualPlan**：prod 仅 **rolling 160课时** = true，其余全 false。「(仅优惠档)」≠ isAnnualPlan，仅表示 price=null 只设 priceB。**忠实复刻**。
- **续费门槛**：rolling≥40 / seasonal≥30，同 CourseCategory 累计，OR 任一达标激活续费政策。
- **标准/优惠档**：SKU price/priceB + 期模板 tuition/tuitionB + textbookPrice/textbookPriceB；列表「未配置优惠档」告警 = 某期 priceB 有但对应期 tuitionB 缺（本 seed 数据已对齐 prod，不触发）。

## 4. 落地架构（CommonJS 共享模块，dev+prod 同源）
```
prisma/seed-data/
  README.md              # 种子规范文档（痛点 #4）
  index.cjs              # module.exports={seedCatalog}; 按依赖序编排
  discount-policies.cjs  # 11 政策数据 + loadDiscountPolicies(prisma)
  course-catalog.cjs     # 4 分类+2 课程+18 SKU+48 期模板 + loadCourseCatalog(prisma)
  system-configs.cjs     # 续费门槛+月目标 + loadSystemConfigs(prisma)
```
- **为何 .cjs**：prod `node seed-prod.cjs` 不能 import TS；.cjs 同时被 seed.ts(tsx interop `require`)与 seed-prod.cjs(原生 require) 消费 → 真单一真相源。
- loader 全收 `prisma` 参数（不自带 client），纯函数；全 `upsert by 语义id` 幂等。
- 依赖序：**discount-policies → course-catalog（SKU 引用续费政策 id，FK Restrict）→ system-configs**。
- 语义 id 约定：`seed-cat-en-drama`/`seed-cat-en-regular`/`seed-course-rolling`/`seed-sku-rolling-160`/`seed-tpl-<sku>-<seq>`/`seed-policy-new-ceo`/`seed-policy-renew-90`。金额一律「分」。
- system_configs key 字符串在 .cjs 内联（跨 TS/CJS 边界无法 import 常量）+ 注释指向 `SYSTEM_CONFIG_KEYS`；dev seed 末尾加断言校验一致。

## 5. 权威数据（prod 导出，实现按此 1:1 编码）
### 课程分类（4，全局）
| 语义id | name | parent | sort |
|---|---|---|---|
| seed-cat-en-drama | 英文戏剧课程 | (top) | 1 |
| seed-cat-en-regular | 常规课 | 英文戏剧课程 | 1 |
| seed-cat-cn-drama | 中文戏剧课程 | (top) | 2 |
| seed-cat-cn-regular | 常规课 | 中文戏剧课程 | 1 |
### 课程（2，挂 英文戏剧课程 top；status=1 上架；sort=0）
- seed-course-rolling = rolling新融合课程
- seed-course-seasonal = multi-seasona春暑秋寒
### SKU — rolling（seasonality=rolling，price/priceB 分）
| 语义id | name | period | price | priceB | isAnnual | sort |
|---|---|---|---|---|---|---|
| seed-sku-rolling-trial | 体验课 | 1 | 14000 | 12000 | f | 0 |
| seed-sku-rolling-40 | 40课时 | 40 | 409800 | 339800 | f | 5 |
| seed-sku-rolling-80 | 80课时 | 80 | 819600 | 679600 | f | 8 |
| seed-sku-rolling-160 | 160课时 | 160 | 1580000 | 1280000 | **t** | 10 |
- rolling 期模板（allowedSeasons 空串）：trial seq1 h1 t14000/tB12000；40 seq1 h40 t389800/tB319800 tb20000/tbB20000；80 seq1 h80 t779600/tB639600 tb40000/tbB(null)；160 seq1 h160 t1500000/tB1200000 tb80000/tbB80000。
### SKU — seasonal（seasonality=seasonal）
| 语义id | name | period | price | priceB | renewBind | sort |
|---|---|---|---|---|---|---|
| seed-sku-seasonal-trial | 体验课 | 1 | 14000 | 12000 | - | 0 |
| seed-sku-seasonal-30new | 30课时(仅限新人仅暑寒售卖) | 30 | 209900 | 209900 | - | 2 |
| seed-sku-seasonal-30 | 30课时(春/暑/秋/寒) | 30 | 409800 | 319800 | - | 5 |
| seed-sku-seasonal-60 | 60课时(春/秋+暑/寒) | 60 | 619700 | 549600 | - | 10 |
| seed-sku-seasonal-60tw | 60课时(春/秋+春/秋一周两次课) | 60 | 719800 | 639600 | **renew-60** | 15 |
| seed-sku-seasonal-90a | 90课时(春+暑+秋) | 90 | 929700 | 810000 | **renew-90** | 18 |
| seed-sku-seasonal-90b | 90课时(秋+寒+春) | 90 | 929700 | 810000 | **renew-90** | 20 |
| seed-sku-seasonal-90c | 90课时(春/秋+暑/寒+春/秋) | 90 | null | 850000 | - | 23 |
| seed-sku-seasonal-120y | 120课时(一年) | 120 | null | 990000 | **renew-120** | 30 |
| seed-sku-seasonal-120tw | 120课时(春/秋+春/秋一周两次课) | 120 | 1439600 | 1200000 | **renew-120** | 35 |
| seed-sku-seasonal-150 | 150课时 | 150 | null | 1260000 | **renew-150** | 40 |
| seed-sku-seasonal-180 | 180课时(两年) | 180 | null | 1560000 | **renew-150** | 45 |
| seed-sku-seasonal-240 | 240课时(两年) | 240 | null | 1880000 | **renew-150** | 50 |
| seed-sku-seasonal-240tw | 240课时(一周两次课) | 240 | 2700000 | null | - | 55 |
- seasonal 期模板共 44 行（见 /tmp/prod2.txt §PERIOD_TEMPLATES，每行 seq/allowedSeasons/hours/tuition/tuitionB/tbPrice/tbPriceB 1:1 录入，'-' = null）。
### 招新政策（businessType=new, needApproval=t, approverType=1, scope=1）
| 语义id | name | type | applyTo | value | valueB | sort |
|---|---|---|---|---|---|---|
| seed-policy-new-ceo | 总经理优惠 | 1 | tuition | 150000 | 150000 | 1 |
| seed-policy-new-teacher | 教师子女 | 1 | tuition | 100000 | 100000 | 2 |
| seed-policy-new-keyclient | 大客户/企业优惠 | 1 | tuition | 80000 | 80000 | 3 |
| seed-policy-new-pr | 公关优惠 | 1 | tuition | 60000 | 60000 | 4 |
| seed-policy-new-staff | 员工子女 | 2 | tuition | 80000 | 80000 | 5 |
| seed-policy-new-second | 二胎子女 | 1 | all | 80000 | 80000 | 6 |
| seed-policy-new-special | 特殊类别 | 1 | tuition | 0 | 0 | 7 |
### 续费政策（businessType=renew, type=3, scope=2, applyTo=tuition, needApproval=f）
| 语义id | name | value | valueB | sort |
|---|---|---|---|---|
| seed-policy-renew-60 | 60课时优惠减免 | 33300 | 20000 | 0 |
| seed-policy-renew-90 | 90课时 | 55500 | 50000 | 3 |
| seed-policy-renew-120 | 120课时 | 88800 | 50000 | 5 |
| seed-policy-renew-150 | 150课时以上 | 0 | 100000 | 8 |
### SystemConfig
- renew_threshold_rolling = "40"；renew_threshold_seasonal = "30"；sales_month_target.default = "5000000"

## 6. 接线
- **dev `seed.ts`**：「4. 课程分类」区块后加 `const { seedCatalog } = require("./seed-data/index.cjs"); await seedCatalog(prisma);`（占位数据全保留）。
- **prod `seed-prod.cjs`**：admin/级别后加 `const { seedCatalog } = require("./seed-data/index.cjs"); await seedCatalog(prisma);`；`seed-prod.ts` 同步加（保持注释承诺的一致性）。
- **deploy.sh**：db-reset「6.5/7」`seed_files` 增加 4 个 `prisma/seed-data/*.cjs`，docker cp 前 `mkdir -p /app/prisma/seed-data`（防 lessons #212：本地改了 reset 没生效）。
- npm 入口沿用 `npm run db:seed`（→ tsx seed.ts）；不新增脚本。

## 7. 验证
- dev `./deploy.sh dev db-reset` → 系统设置核对 分类/课程/SKU/期模板/招新7+续费4政策/续费门槛 == 截图与 prod；列表无「未配置优惠档」误报；下单页 招新/续费/年报优惠正确生效（rolling-160 享 scope=1）。
- `npm run db:seed` 二次跑幂等无重复。
- `npx tsc --noEmit` 0 error；`db:check-drift` 仍「无漂移」；不破坏占位数据与合成业务流。
- prod **不跑**（保留现有数据）；仅 tsc/构建确认 seed-prod.cjs 语法正确，留待未来重建时生效。

## 8. 不做 / 风险
- 不动 prod 现有 11 政策/18 SKU 的随机 cuid（语义 id 仅用于全新库；未来 prod 重建才落地语义 id）。
- 不播种 Goods（教材内联）；不动校区 priceTier；不改价格引擎/UI。
- 风险：dev 现存 10 条手工政策为 reset 前残留，reset 后由 seed 重建为 11 条语义 id 政策（符合预期）。
