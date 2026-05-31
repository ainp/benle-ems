# prisma/seed-data —— 课程目录种子（规范）

> 把「课程体系 + 优惠政策 + 续费门槛/月目标」这套**业务配置基线**固化为可重置、可编辑、单一真相源的种子。
> 数据以 **prod 生产库**为权威基准导出，1:1 复刻（见 `tasks/plan_seed_catalog.md`）。

## 为什么存在（解决的痛点）
- 课程（rolling 新融合 / multi-seasonal 春暑秋寒）、招新/续费优惠政策、续费门槛——以前**只存在于 prod 手工录入**，重置数据库或新建环境就丢失，dev 也没有可下单的真实课程。
- 旧 `seed-prod.cjs` 里曾内联 7 条 `value=0` 的占位优惠政策，与真实金额脱节、无续费政策、无课程。
- 本目录把这套配置抽成**dev 与 prod 共享的单一真相源**：改一处，两端一致。

## 单一真相源 / 双端消费
全部模块写成 **CommonJS（`.cjs`）**，因为 prod 用纯 `node prisma/seed-prod.cjs` 跑（不能 import TS）：
- **dev**：`prisma/seed.ts`（tsx）用 `createRequire` 加载 → 在通用占位数据之外追加这套真实课程。
- **prod**：`prisma/seed-prod.cjs`（node）`require("./seed-data/index.cjs")` → 在 HQ/角色/admin/级别字典之外追加。
两端调用同一个 `seedCatalog(prisma)`，数据完全一致。

## 目录结构
```
prisma/seed-data/
  index.cjs              # 编排入口：seedCatalog(prisma)，按依赖顺序幂等装载
  discount-policies.cjs  # 招新 7 + 续费 4 政策
  course-catalog.cjs     # 4 分类 + 2 课程 + 18 SKU + 48 期模板
  system-configs.cjs     # 续费门槛(rolling/seasonal) + 销售月目标默认值
  README.md              # 本文件
```

## 装载顺序（务必保持）
`index.cjs` 严格按依赖序执行，**不可调换**：
1. **优惠政策** —— 续费政策的 id 被 SKU 的 `renewalDiscountPolicyId` 外键引用（`onDelete: Restrict`）。
2. **课程目录** —— SKU 引用上一步的续费政策 id。
3. **系统配置** —— 独立，放最后。

## 核心约定
- **金额单位一律「分」**（¥3398 → `339800`）。
- **语义固定 id**（非随机 cuid）：`seed-cat-*` / `seed-course-*` / `seed-sku-*` / `seed-policy-new-*` / `seed-policy-renew-*`。
  → 全部 `upsert by id`，**幂等**：重复跑不产生重复行；可读、可在代码里直接定位编辑。
- **幂等边界**：对全新库（dev `db-reset` / 未来 prod 重建）建立完整基线；对**已有数据的 prod 不应重复跑**（它已是随机 cuid 的真实数据，语义 id 只在重建时落地）。

## 如何安全编辑（最常见操作）
| 你想改 | 改哪里 |
|---|---|
| 某 SKU 的标准/优惠档价 | `course-catalog.cjs` 对应 SKU 的 `price`/`priceB`（整 SKU 价）**和**其 `templates` 里各期 `tuition`/`tuitionB`（期级学费，二者需自洽：期级学费之和 ≈ 整价 − 教材费） |
| 某期教材费 | 该期模板 `textbookPrice`/`textbookPriceB`（`0`=免，`null`=不适用） |
| 招新/续费政策金额 | `discount-policies.cjs` 的 `value`(标准档)/`valueB`(优惠档) |
| 续费门槛 / 月目标 | `system-configs.cjs` 的 `value`（字符串，分） |
| 新增一门课程/SKU | `course-catalog.cjs` `COURSES` 数组追加；SKU 必含 `templates`（rolling 单期 `allowedSeasons:""`，seasonal 每期填 `spring,summer,autumn,winter` 子集） |

### 字段语义速查（权威定义见 `prisma/schema.prisma`）
- `CourseSku.price/priceB`：标准档(`Campus.priceTier=1`)/优惠档(`=2`)整 SKU 价；`null`=该档不可售。
- `CourseSku.seasonality`：`rolling`(不分季节，滚动开课) / `seasonal`(每期绑季节)。
- `CourseSku.isAnnualPlan`：`true`=可享 `scope=1` 招新优惠（本基线仅 `seed-sku-rolling-160`）。
- `CourseSku.renewalDiscountPolicyId`：绑定**一条** `type=3` 续费政策（续费订单自动套用，销售不可改）。
- `CourseSkuPeriodTemplate.allowedSeasons`：逗号分隔 `spring/summer/autumn/winter`；`tuition/tuitionB`=该期标准/优惠档学费。
- `DiscountPolicy.type`：1=固定减免 2=特殊定价 3=续费优惠；`scope`：1=招新(按 `isAnnualPlan`) 2=续费；`applyTo`：tuition/textbook/all；`businessType`：new/renew。

## ⚠️ 跨文件一致性约束
- **续费政策 id ↔ SKU 绑定**：改 `discount-policies.cjs` 里续费政策的 `id`，必须同步 `course-catalog.cjs` 中 SKU 的 `renewalPolicyId`，否则外键约束报错。
- **system-configs.cjs 的 key/默认值** 必须与 `src/services/system-config.service.ts`（`SALES_MONTH_TARGET_DEFAULT_KEY` 等）+ `src/services/discount-eligibility.ts`（续费门槛 key）保持一致。

## 运行 / 验证
```bash
# dev：重置并重新装载（含本目录种子）
./deploy.sh dev db-reset            # docker cp prisma/. → 容器，含 seed-data/
# 或仅幂等补种（不清库，靠语义 id 不会重复）
npm run db:seed                      # → tsx prisma/seed.ts → seedCatalog

# prod：随 deploy.sh prod seed / db-reset 自动 scp seed-prod.cjs + seed-data/ 进容器
#   （当前 prod 已有真实数据，不重复跑；仅未来重建时生效）

# 离线数据完整性自检（不连库）
node -e "require('./prisma/seed-data/index.cjs')"   # 能 require 即语法 OK
```
重置后到 **系统设置 → 课程管理 / 优惠政策** 核对：rolling(4 SKU)/seasonal(14 SKU) 课程、招新 7 + 续费 4 政策、续费门槛 40/30，应与 prod 一致；列表无「未配置优惠档」误报。

## 边界 / 不做
- **不动**通用占位课程（`cat_drama` 等 18 门）及依赖它的合成测试数据——它们供 dev 订单/班级/课时等测试挂靠，与本基线并存（不同 id 前缀）。
- **不播种** `Goods`（prod 教材费全部内联在期模板，无 Goods 外键）。
- **不动**校区 `priceTier`（dev 保持全标准档；prod 校区已是优惠档）。
- **不动**价格引擎 / 下单 UI。
