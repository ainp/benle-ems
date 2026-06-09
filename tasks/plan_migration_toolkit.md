# 迁移工具产品化 — 完整规划

> 战略转向（2026-05-30）：斗门珠峰数据只是真实库的**切片**，**方法与工具才是资产**。
> 目标：任意校区可「一键 dry-run→对账→apply」，真实库随时一步迁入。
> ~~前提已定：班级/排课/考勤不迁移~~ → **已推翻：Phase 8（2026-06）班级/排课/考勤全迁，15 校区 prod 上线**（见 plan_p8_teaching.md）。

## 1. 现状诊断（工具盘点）

| 维度 | 现状 |
|---|---|
| ✅ 核心迁移链 | 11 脚本全用 `lib/etl.ts` 成熟框架（idmap/dry-run/RLS门禁/pg_dump/对账），珠峰已验证 |
| ❌ 硬编码校区 | 几乎所有脚本 `TARGET_DEPT=114` 常量写死，换校区要改代码 |
| ❌ 废稿混杂 | 8 个旧 `utils.ts` 框架废稿（01_system/02_students/03_leads/04_products/07_class_hours/08_classes/09_promotions/10_finance），命名与正式脚本重叠 |
| ❌ 无编排器 | 手工逐个跑 + 手工 dry-run/apply 门禁，无断点续跑/对账汇总 |
| ⚠️ 仅验证单一场景 | 只验证「直营·单 org（HQ）」；**加盟多租户（独立 organizationId）未验** |

**成熟迁移链（DAG 依赖顺序）**：
`01_org_campus → 02_users → 03_students → 04_marketing → 05_referrals → 06_products(+06b/06c) → 05_orders → 06_payments → 06m_class_hours`

## 2. 旧库校区全景（21 个）

- 直营 9（有数据）：井岸113(5357单) / 吉大116(2795) / 中珠115(2296) / **珠峰114(1956·已迁)** / 南朗121 / 印象城119 / 湾仔沙117 / 东莞120 / 体育中心118
- 加盟 8（franchise=1）：武汉中南122(439) / 榆林高新126 / 西安曲江123 / 神木黄庄124 / 东莞星河城127 / 神木新村125 / 测试101·102
- 空节点 3：顶级部门111 / 新部门110 / 本乐戏剧100（组织节点，非实体校区）

⚠️ `01_org_campus:44` 当前 `if franchise!=0 throw`——**仅迁直营**。加盟校区是独立租户，需多租户改造。

## 3. 目标架构

### 3.1 校区参数化（消除硬编码）
新增 `scripts/migrate-legacy/campus-config.ts`：
```ts
export const CAMPUS_CONFIG: Record<number, {
  deptId: number; priceTier: 1|2; franchise: number;
  orgCode: string; orgName: string;   // 直营→HQ；加盟→独立 org
}> = {
  114: { deptId:114, priceTier:2, franchise:0, orgCode:"HQ", orgName:"本乐戏剧教育总部" },
  // 122: { deptId:122, priceTier:?, franchise:1, orgCode:"WHZN", orgName:"武汉中南" },
};
```
所有脚本 `TARGET_DEPT` 改为读 `--dept=N` 参数 + 查 config。

### 3.2 编排器（一键全链）
新增 `scripts/migrate-legacy/migrate-campus.ts`：
```
npx tsx migrate-campus.ts --dept=122            # 全链 dry-run + 对账报告
npx tsx migrate-campus.ts --dept=122 --apply    # pg_dump → 逐阶段 apply → 验证
npx tsx migrate-campus.ts --dept=122 --apply --from=05_orders  # 断点续跑
```
- 按 DAG 顺序串行调用各阶段（复用现有脚本的 main）
- 统一 dry-run→apply 门禁、一次 pg_dump 兜底、阶段间 idmap 自动衔接
- 全程对账汇总（各阶段 count + 不变量），任一门禁失败即停
- 幂等：idmap 已支持，`--from` 断点续跑

### 3.3 框架统一 + 废稿清理
- 废弃 8 个 `utils.ts` 废稿 → 移入 `scripts/migrate-legacy/_deprecated/`（保留 git 历史，不污染主目录）
- ~~班级排课废稿 `08_classes` 一并归档（决策不迁）~~ → **Phase 8 已实现 08a-08f 并全迁**
- 探查脚本 `0X_explore_*` / `0Xb_build_*` 移入 `_explore/` 子目录

### 3.4 加盟多租户改造（全覆盖关键）
- `01_org_campus` 解除 `franchise!=0 throw`：加盟校区建**独立 Organization**（orgCode/orgName 来自 config），dataOwnership=franchisee_only
- 后续阶段 organizationId 取该校区的 org（非 HQ）
- **RLS 隔离验证**：加盟校区数据在其 org 上下文可见、在 HQ/其他 org 不可见（assertVisibleInTx + 跨 org 不可见断言）
- 这是新系统多租户能力的真正端到端验证

### 3.5 班级排课（Phase 8 已迁 — 推翻早期「不迁」决策）
~~废弃 08_classes；新系统投产后由校管重新建班~~ → **2026-06 Phase 8 实现 08a-08f 六阶段**（班级/班级学生/班级教师/排课/考勤 + 回填订单期↔班级），全 15 校区 prod 上线，随编排器自动执行。课时余额仍由 06m 作期初。详见 plan_p8_teaching.md。

## 4. 实施路线（用户决策 2026-05-30：先产品化再验证，第二校区=武汉中南122）

| 阶段 | 内容 | 状态 |
|---|---|---|
| **P1 参数化** | campus-config + 脚本去硬编码 `--dept=N` | ✅ 完成（01+8 脚本参数化 + 加盟 org + 114 回归零破坏）|
| **P2 编排器** | migrate-campus.ts 一键全链 + 对账汇总 + 断点续跑 | ✅ 完成（10 阶段 spawn 链 + DAG 预检 + 单次 pg_dump + 114 全链 dry-run 全绿）|
| **P3 加盟多租户** | 01 解除直营限制 + 加盟独立 org + RLS 跨租户隔离验证 | ✅ 完成（dev：122 加盟 org 路径 + 双向隔离 4 断言全绿）|
| P4 一键验证 | 用编排器跑武汉中南122全链，验普适+全覆盖 | ⬜ |
| **P5 清理收尾** | 废稿归档(_deprecated) + 目录整理 + SOP 文档 | ✅ 完成（10 废稿→_deprecated / 19 探查→_explore / 主目录精简至 17 工具 / SOP §9 + README）|

### P1 地基已完成（2026-05-30）
- `campus-config.ts`：114(直营/HQ) + 122(加盟/WHZN) 配置；getCampusConfig/isDirect helper
- `lib/etl.ts` 参数化：EtlOptions+deptId / parseEtlOptions 解析 `--dept=N`(默认114) / banner 显示校区 /
  **IdMapStore 按校区隔离 idmap**（114 无后缀兼容现有+verify，其它 `.d<dept>`）/ 备份标签加 `_d<dept>`
- 验证：114 dry-run 正常、idmap 无后缀命中、零破坏现有
- **设计决策**：114 idmap 不加后缀 = 保护珠峰现有 idmap + 53 个 verify 脚本零改动（最小破坏）

### P1 参数化全部完成（2026-05-30）
- 9 个脚本去硬编码：01_org_campus（含加盟独立 org）+ 02_users/03_students/04_marketing/05_referrals/06c_classrooms/05_orders/06_payments/06m_class_hours
- **shadow 策略**：删 module 级 `const DEPT=114`，main 内 `const DEPT=opts.deptId`/`HQ_CODE=cfg.orgCode` → SQL 里 `${DEPT}`/`[HQ_CODE]` 全自动正确，改动最小
- 06_products 保持平台级（产品全局，加盟产品归属属 §下方关键发现，P4 决策）
- **114 回归验证零破坏**：02/05_orders/06m dry-run 全部正常（orgId 命中、对账 28200、不变量 0 违例）

### P2 编排器完成（2026-05-30）
- `migrate-campus.ts`：按 DAG 顺序 spawn 10 个写库阶段（子进程模式，非 import——各脚本自 parse argv + 自 process.exit + 自带门禁，spawn 最稳）
- **DAG 由 loadFrom 反推**（非凭记忆）：`05_orders` 依赖 01/02/03/04/06_products；`06_payments`/`06m` 依赖 05_orders
- **dry-run 链限制处理**：各脚本仅 `--apply` 落 idmap → 全新校区 dry-run 下游缺上游 idmap。编排器据 DAG **预检 idmap 文件存在性**，dry-run 对"上游未落库"阶段标记「⏭ 待上游 apply」跳过（非误报失败）；apply 模式若 `--from` 跳过未落库上游则**启动前拒绝**（避免 pg_dump 后半途失败）
- **单次 pg_dump**：prod+apply 仅首个执行阶段做整库快照，其余传新增的 `--skip-backup`（pg_dump 整库，任一阶段快照都是有效回滚点）；etl.ts 加 `skipBackup` 字段 + `--skip-backup` 解析
- **断点续跑** `--from=<phase>`；`--list` 只打印计划不执行；B 类准备项（非 114）启动前强提醒
- **114 全链 dry-run 验证全绿**：10 阶段 spawn 全跑通，逐阶段门禁全过（归属/唯一性/RLS 可见性/金额不变量），关键不变量复现（periodRemains 对账 28200 / ClassHour 1945 / 金额违例 0 / orders 1906 + payments 1901 RLS 可见），汇总表 + 耗时齐全（总 ~25s）

### P3 加盟多租户验证完成（2026-05-30，dev）
- **01_org_campus --dept=122 dry-run**：旧库 system_dept(122) franchise=1 与 campus-config 一致；WHZN 独立 org 正确建为 `type=franchise / dataOwnership=franchisee_only`；校区幂等+归属断言全过
- **新增 `p3_tenant_isolation.ts`**：单事务回滚的跨租户隔离验证（恒回滚，零残留，永不写库）
  - superuser 建加盟探针（WHZN org + organizationId=WHZN 的探针 student）→ `SET LOCAL ROLE ems_app` + enforce_rls → 事务内反复 `set_config('app.current_org_id')` 切两个 org 上下文双向读
  - **四条双向断言全绿**：加盟 ctx 下探针可见(1)/HQ 不可见(0)；总部 ctx 下探针不可见(0)/HQ 可见(基线 1626）
  - 证明：加盟校区数据与总部 RLS 下**双向不可见**——多租户隔离能力端到端成立，加盟校区可安全迁入
- RLS policy（`organizationId = app.current_org_id` OR bypass）dev/prod 同一 migration（`rls_deny_by_default`），dev 真实规模（1626 学生）验证已具代表性；prod 复验为只读+回滚（零残留），需开隧道+授权

### ⭐ 关键发现：脚本分两类，决定"全覆盖/一键"的真实边界
- **A 类（纯结构参数化，已自动化）**：org/users/marketing/referrals/classrooms/orders/payments/class_hours
  —— 换校区只需 `--dept=N`，零人工。
- **B 类（校区特定业务数据，每校区一次性人工准备）**：
  - `03_students`：学校别名复核表(school_alias_reviewed.csv)+SchoolDict+城市+命中阈值，均为珠海特定。
    新城市需走 03b 流程建该城市的别名复核表 + 字典。
  - `06_products`：产品规格是业务建模（路线 X 归档旧+建新目录），加盟产品归属（共用总部/独立）需决策。
- **结论**：**工具/方法可全覆盖、可一键编排，但每个新校区有不可消除的「业务数据准备」前置**
  （学校映射、产品目录），这是数据本质而非工具缺陷——这正是 P4 武汉要走通的完整流程。

## 5. 第二校区验证选型（待决策）

| 候选 | 规模 | 验证价值 |
|---|---|---|
| **加盟·武汉中南 122** | 439单/201生 | ⭐ 验**多租户（独立 org）+ 加盟逻辑**，暴露问题最多，最接近"全覆盖" |
| 大直营·斗门井岸 113 | 5357单/1922生 | 验**大规模性能**，同构直营 |
| 中直营·吉大 116 | 2795单/694生 | 同构直营，最快出结果 |

## 6. 一键实时迁移最终形态（P2 后）
```
npx tsx migrate-campus.ts --dept=N --apply
  → 自动 pg_dump 兜底
  → 全链 dry-run（对账门禁逐阶段）
  → 通过则 apply（idmap 衔接 + RLS 门禁）
  → 输出迁移验证报告（各表 count + 余额对账 + 跨租户隔离）
```
真实库随时一步迁入；多校区批量可循环 `for dept in ...`。

## 7. 风险与对策
- **各校区 priceTier 不同** → config 显式声明，价格引擎按档走
- **加盟 RLS 隔离** → 跨 org 不可见断言进门禁，防数据串租户
- **大校区性能**（井岸 5357单/10609课时）→ 编排器分批 + 进度日志
- ~~**班级排课缺失** → 投产前校管建班~~ → **Phase 8 已补迁班级/排课/考勤（全 15 校区 prod）**
- **产品规格** → 各校区按珠峰模式归档旧 + 建本校在售目录（路线 X 可复用）
