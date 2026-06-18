# 架构方案:课时账户重构 —— 双账户模型(正规课 / 假期课)

> 状态:**Phase 1 规划 · 待用户批准**(未写任何业务代码)
> 分支策略:`git worktree` 开 `refactor/dual-account`,验证通过 `--no-ff` 合并 main
> 关联记忆:[[migration-driven-dev]] · [[reset-remigrate-on-code-change]]
> 修订:v2 已纳入 Codex 对抗审查的 high/medium 两项(见 §10)

---

## 0. 一句话目标

把"每个 SKU 期一个隐式课时账户"的模型,塌缩为:

> **课时账户 = 学生 × 顶级课程品类(rootCategory) × {正规课, 假期课}**
> 归并规则(按 `OrderItemPeriod.season`):`春/秋/rolling → 正规课`;`暑/寒 → 假期课`
> 班级分两类(正规/假期);选班 + 扣课时按 `(品类, 账户类型)` 匹配,不再按精确季节学年。

---

## 1. 用户痛点 → 本方案如何解

| 痛点(现状) | 根因 | 本方案 |
|---|---|---|
| 零散课时分散在已上课的各期账户里 | 每期独立余额,消耗后剩余卡在期里 | 同账户内课时池化(FIFO 一个池),剩余可报任意同账户班级 ✅ |
| 转期复杂(春↔秋/暑↔寒/跨档) | 期是排课单位,换期=转期 | 同账户内换班即可,**同档转期自然消失** ✅ |
| rolling ↔ seasonal 跨体系互转最复杂 | 两套体系账户隔离 | 同品类下 rolling 与春秋同属"正规课",**跨体系转消失** ✅ |

---

## 2. 现状架构(调研结论,带证据)

### 2.1 课时账户其实是三层(非"每期一账户"的直觉)

| 层 | 载体 | 粒度 | 作用 |
|---|---|---|---|
| 财务真相源 | `ClassHour` | **按 OrderItem(每次购买)一条**,键 `(studentId, courseId)` | `period/periodRemains` + `tuition/tuitionRemains` + `unitPrice` |
| "分期账户" | `OrderItemPeriod` | 每 SKU 拆 1~n 期,带 `season/seasonYear/periodHours/consumedHours/classId` | 退费按期 / 合同一期一签 / 按期确认教材收入 |
| 流水 | `ClassHourLedger` | append-only | 审计 |

### 2.2 关键事实(决定方案形态)

1. **扣课时是 `(studentId, courseId)` FIFO**,不按季节/期(`schedule-attendance.ts:152`→`class-hour-balance.service.ts:154`)。扣完才用 `consumePeriodsForOrderItem` 按 `seqNo` 升序补 `consumedHours`(`class-hour-balance.service.ts:553`)。
   → **现状"分期隔离"在消耗端本就是漏的**(上暑期班可能先填春期 consumedHours),合并账户是顺势而为。
2. **不同课程的课时现在严格隔离**(扣戏剧只扣戏剧的 ClassHour)。这是要保留的核心保证 —— 新模型把隔离维度从 `courseId` 上提到 `rootCategoryId`。
3. **`ClassHour.unitPrice` 每条独立**,FIFO 跨多条各算各价。新模型只是把 FIFO 范围扩到 `(rootCategoryId, accountType)`,**单价口径自然延续,无需加权平均**。

### 2.3 数据现状(dev = prod 镜像,§10 已实证)

- 现行体系两门课 `seed-course-rolling` / `seed-course-seasonal`:**0 订单 / 0 期 / 0 课时 / 0 班级**(目录已配,未开卖)。
- 历史课程:`class_hours` 活跃(periodRemains>0)dev 8722 / prod 8739 条,rootCategoryId **全 NULL**(迁移数据)。
- `period_transfers`:**0 条**(转期代码极复杂但生产从未使用)。
- 现行体系顶级品类 id:`seed-cat-en-drama`(英文戏剧课程)、`seed-cat-cn-drama`(中文戏剧课程)。

> **结论:现行体系零存量 → 新模型干净落地,几乎零数据迁移。历史课程整体冻结在老逻辑继续消化。**

### 2.4 season → 账户映射(全局统一,无例外)

期模板 `allowedSeasons` 分布证明组合不跨界:`spring,autumn`(23) 全在正规、`summer,winter`(13) 全在假期、`spring,summer,autumn,winter`(33) 归属取决于下单时实际选定的 `season`。
→ 纯函数即可:`seasonToAccountType(season) = (summer|winter) ? holiday : regular`(null/rolling→regular)。**不需要可配置映射表。**

---

## 3. 核心设计抉择(方案对比)

### 抉择 A:账户类型(accountType)用什么载体? 【最关键】

| 方案 | 做法 | Effort | Risk | 维护 |
|---|---|---|---|---|
| **A1 ClassHour 加字段(推荐)** | `ClassHour` 加 `accountType`(regular/holiday) + 回填 `rootCategoryId`;现行体系下单时按期 season 把一笔购买拆成最多 2 条 ClassHour(春秋一条/暑寒一条);扣课时 FIFO 范围 = `(studentId, rootCategoryId, accountType)` | 中 | 低 | 低 |
| A2 独立 StudentAccount 表 | 新建 `StudentAccount(studentId, rootCategoryId, accountType, periodRemains, tuitionRemains)`,ClassHour 退化为流水 | 高 | 高 | 中 |
| A3 虚拟账户(不落字段) | 扣课时时实时 join `OrderItemPeriod.season` 分组计算 | 低 | 高 | 高 |

**推荐 A1**。理由:① ClassHour 仍是单一真相源,与现有 58 文件依赖、退费/收入口径无缝衔接;② 单价口径延续(每条 ClassHour 各带 unitPrice);③ 扣减性能不变(仍是索引 FIFO);④ 与历史数据天然共存(历史 ClassHour `accountType=NULL` 走老 `courseId` FIFO,现行 ClassHour `accountType` 非空走新 FIFO)。
A2 改动面失控(58 文件),A3 每次扣课时 join 计算、易错且慢。

### 抉择 B:ClassHour 拆账户的粒度

现状 per-OrderItem 一条。新模型现行体系:**per-(OrderItem × accountType)**。
- rolling OrderItem → 全进正规,1 条。
- seasonal OrderItem 若横跨春秋+暑寒(如"120课时一年""90课时春暑秋")→ 拆 2 条:正规条(累加春/秋期的 periodHours+tuition)、假期条(累加暑/寒期)。
- `period`/`tuition`/`unitPrice` 按归类后的期金额重算;`rootCategoryId` 回填;`courseId` 仍记(用于追溯,但不再是 FIFO 键)。

### 抉择 C:班级如何绑定账户类型

- `Class` 加 `accountType`(regular/holiday,nullable —— 历史班级为 NULL)。
- 现行体系班级:填 `accountType`,**不填** `season/seasonYear`(解耦)。
- 历史班级:维持 `courseId + season + seasonYear` 老逻辑。
- 新建班级 UI:现行体系课程 → 季节笛卡尔积下拉改为"正规课/假期课"二选一;历史课程 → 维持原样。

### 抉择 D:双逻辑如何分流(现行 vs 历史)— fail-closed 设计【已纳入 Codex medium】

**核心不变量:已生成数据走新还是老,由该行自身的 `accountType` 决定,而非运行时白名单。**
- 历史 `ClassHour`/`Class` `accountType=NULL` → 永远走老 `courseId` 逻辑(稳定,配置漂移不影响)。
- 现行 `ClassHour`/`Class` `accountType` 非空 → 永远走新 `(rootCategory, accountType)` 逻辑。
- 白名单 `SystemConfig.dual_account_root_category_ids`(默认 `["seed-cat-en-drama","seed-cat-cn-drama"]`)**只在"下单/建班生成新数据、决定要不要打 accountType 标记"这一刻使用**;不参与"已有数据怎么扣"。

**fail-closed 规则(配置丢失/解析失败时,绝不静默回退):**
1. 启动期 + 迁移期:白名单必须存在且为合法 JSON 数组,否则**抛错 fail-closed**,应用拒绝带病运行。
2. 下单 / 建班 / 扣课时命中现行品类目录(`course.categoryId ∈ 白名单`)时,**必须能成功写出/读到 `accountType`,否则拒绝该操作(抛错)**,绝不回退老逻辑生成 `accountType=NULL` 的脏数据。
3. → 杜绝"同批现行订单一会新一会老、账户键漂移、已付余额不可见"。

### 抉择 E:OrderItemPeriod 在现行体系下的去留

**保留**。它继续承载:退费按期、合同一期一签、按期确认教材收入、`consumedHours`(退费理论值计算)。
变化:① `season` 仍记(用于映射账户 + 退费展示);② **不再是排课/扣课时单位**;③ 入班真相源回归 `ClassStudent`(期的 `classId` 在现行体系下弱化为"首次入班参考",或留空)。

---

## 4. Schema 改动草案(Prisma,增量 migration,零破坏)

```prisma
model ClassHour {
  // ... 现有字段不动
  accountType String? @db.VarChar(10)  // regular=正规课 holiday=假期课;NULL=历史课程(走老 courseId 逻辑)
  @@index([studentId, rootCategoryId, accountType])  // 新 FIFO 复合索引
}

model Class {
  // ... 现有字段不动(season/seasonYear 保留给历史班级)
  accountType String? @db.VarChar(10)  // regular/holiday;NULL=历史班级
  @@index([categoryId, accountType])
}

// SystemConfig 新增一行(非 schema 改动,数据):
// key="dual_account_root_category_ids" value='["seed-cat-en-drama","seed-cat-cn-drama"]'
```

- 全部 nullable + 新增索引,**对历史数据零影响**(历史 accountType=NULL)。
- migration 走 `prisma migrate dev` 正规生成(铁律 19/db:check-drift)。
- **不删任何字段/表**(转期 `PeriodTransfer`、按期 `OrderItemPeriod` 全保留,只是现行体系不再写转期)。

---

## 5. 改造清单(按模块)

| # | 模块 | 文件 | 改动 |
|---|---|---|---|
| 1 | 纯函数 | `lib/season.ts` / 新 `lib/account-type.ts` | `seasonToAccountType()` + `isDualAccountCourse()` + 白名单读取(解析失败 fail-closed) |
| 2 | 下单生成课时 | `class-hour-generator.ts:generateClassHoursForOrder` | 现行体系:按期 season 分组,per-(item×accountType) 建 ClassHour;回填 rootCategoryId/accountType(写不出 → 抛错)。历史:不变 |
| 3 | 扣课时 FIFO | `class-hour-balance.service.ts:deduct/credit/calculateRefund/executeRefund` | FIFO where 由 `courseId` → `(rootCategoryId, accountType)`(现行,按 ClassHour.accountType 非空分流);历史保留 courseId 分支 |
| 4 | 点名扣课时 | `schedule-attendance.ts:batchAttendance/modifyAttendance/checkAndDetachIfPeriodLow` | deduct 入参按班级 accountType 决定账户键;自动退班按账户余额判定 |
| 5 | 选班 | `class.service.ts:enrollStudents` | 现行:按 `(rootCategoryId, accountType)` 匹配账户余额 ≥ deduct(不再精确 season/seasonYear);历史不变 |
| 6 | 建班/改班 | `class.service.ts:createClass/updateClass` + `schemas/class.ts` | 加 accountType;现行体系季节下拉 → 正规/假期二选一;命中现行品类必须写 accountType |
| 7 | 退费 | `finance-refund.service.ts`(按期 refundType=2 / 整单 3) | 扣减对应账户 ClassHour;理论值算法不变(仍基于 OrderItemPeriod) |
| 8 | 转期 | `period-transfer.service.ts` | 现行体系**禁用转期入口**(同账户换班替代);历史保留(虽 0 使用) |
| 9 | 余额展示 | `class-hour-balance.service.ts:getBalanceByDeliveryMode` + `wechat-notification.service.ts` | 按 accountType 分桶替代 rolling/seasonal 分桶 |
| 10 | UI | 订单详情 `order-items-card` / 选班弹窗 `period-class-picker-dialog` / 班级表单 | 现行体系展示账户余额、按账户选班;历史展示不变 |
| 11 | 报表 | `report-*.service.ts` | 收入/预收口径不变(基于 ClassHour tuition);新增账户维度可后置 |

---

## 6. 迁移策略(D2:先 dev 镜像实测)

### 6.1 上线前置闸门(回应 Codex high — 强制实证,不靠假设)
部署前**必须**跑审计 SQL(§10.2),活跃历史 ClassHour 命中现行品类数 **必须为 0** 才放行:
- 已实测(§10.1):dev 8722 / prod 8739 活跃,**命中现行品类均为 0**;现行体系订单/课时/班级均 0。
- 若闸门返回 >0(将来现行品类在上线前已积累订单)→ **必须先跑 6.2 兜底回填脚本**再上线,否则中止部署。

### 6.2 幂等回填兜底脚本(安全网,当前空跑)
`scripts/.../backfill-classhour-account-type.{sql,mjs}`(dry-run 默认 + execute):
- 扫 `ClassHour WHERE (course.categoryId ∈ 白名单 OR rootCategoryId ∈ 白名单) AND accountType IS NULL`。
- 关联 `OrderItemPeriod.season` → 回填 `rootCategoryId` + `accountType`(春秋/rolling→regular,暑寒→holiday);横跨两账户的购买拆为 2 条 ClassHour,tuition 按期金额分摊。
- 当前命中 0 → 空跑;将来兜底,保证不存在"命中现行品类却 accountType=NULL"的隔离余额。

### 6.3 常规步骤
1. migration 加 `ClassHour.accountType` / `Class.accountType` + 索引。
2. `SystemConfig` seed 白名单(可重跑)+ 启动校验(解析失败 fail-closed)。
3. 历史 ClassHour 保持 `accountType=NULL`(0 命中,无需回填)。
4. dev 用 prod 完整镜像:跑迁移 → 建现行体系测试订单 → 全链验证(下单/选班/点名/退费)→ 确认历史课程行为零变化。

---

## 7. 测试矩阵(Vitest + Playwright dev/prod)

- **纯函数**:`seasonToAccountType` 全季节 + null;`isDualAccountCourse` 命中/未命中;白名单解析失败抛错。
- **下单生成**:rolling→1 条正规;"春暑秋"SKU→拆正规(春秋)+假期(暑);"一年"SKU→正规+假期;金额/课时归类正确。
- **扣课时**:正规班只扣正规账户;假期班只扣假期账户;跨账户不串;FIFO 多订单单价正确。
- **选班**:账户余额 ≥ deduct 才入班;不足跳过;历史课程选班行为不变(回归)。
- **退费**:按期退/整单退扣对应账户;理论值正确。
- **隔离回归(最高优)**:历史课程(8722+ 活跃课时)下单/点名/退费**行为 1:1 不变**(防止误伤存量)。
- **fail-closed(Codex medium)**:白名单缺失 / 无效 JSON → 命中现行品类的下单/建班/扣课时**拒绝(抛错)**,不回退老逻辑;启动校验抛错;配置恢复后行为一致。
- **上线前置闸门(Codex high)**:审计 SQL 命中现行品类数 = 0;回填脚本 dry-run 幂等空跑。
- **prod smoke**:只读验证历史课程账户 + 现行体系真实下单一条全链。

---

## 8. 风险与回滚

| 风险 | 缓解 |
|---|---|
| 误伤历史课程活跃课时 | accountType=NULL 分支与老逻辑**完全等价**;回归测试锁定 |
| **历史活跃余额被新模型隔离(Codex high)** | **已实证 dev/prod 命中现行品类 = 0**;§6.1 上线前置闸门强制 0 放行 + §6.2 幂等回填兜底 |
| **白名单配置漂移静默回退(Codex medium)** | 账户键真相源 = 数据行 `accountType`(非运行时白名单);配置失败 **fail-closed 拒绝下单**而非回退;启动校验 + 回归测试 |
| 双逻辑分支增加复杂度 | 判定收敛到 1 个 helper;分流只在 3 个入口;历史课时消化完可下线老分支 |
| 拆账户金额舍入 | tuition 按期金额累加(非按比例拆),无舍入误差;Vitest 断言 sum 一致 |
| 部署 | worktree 隔离构建([[reset-remigrate-on-code-change]]);先 dev 全绿 + 你验证,再 prod |

---

## 9. 待你最终拍板的 3 个方案内抉择

1. **抉择 A**(账户载体):推荐 **A1(ClassHour 加 accountType)**。是否认可?
2. **抉择 E**(现行体系下 OrderItemPeriod.classId):推荐入班真相源回归 `ClassStudent`、期 classId 弱化。是否认可?
3. **白名单配置**(抉择 D):推荐用 `SystemConfig` 可配置 + fail-closed(默认英文/中文戏剧两品类),而非硬编码。是否认可?

---

## 10. Codex 对抗审查回应 + 数据审计(v2 新增)

### 10.1 审计结果(2026-06-16,dev + prod 一致)

| 指标 | dev | prod |
|---|---|---|
| 活跃历史 ClassHour(periodRemains>0) | 8722 | 8739 |
| 命中现行品类(via course.categoryId) | **0** | **0** |
| 命中现行品类(via rootCategoryId) | **0** | **0** |
| courseId 为 NULL | 0 | 0 |
| 现行体系订单项 / 课时 / 班级 | 0 / 0 / 0 | 0 / 0 / 0 |

→ Codex high("已付余额被隔离")场景**实证不存在**。但已按 Codex 要求加防御,不依赖"当前是 0"。

### 10.2 审计 SQL(上线前置闸门,部署前必跑,命中数须 = 0)

```sql
SELECT
  count(*) FILTER (WHERE c."categoryId" IN (/*白名单*/) OR ch."rootCategoryId" IN (/*白名单*/)) AS hit_current_system
FROM class_hours ch
LEFT JOIN courses c ON c.id = ch."courseId"
WHERE ch.deprecated=false AND ch."periodRemains">0;
-- hit_current_system 必须 = 0;否则先跑 §6.2 回填脚本再部署
```

### 10.3 两项修复落点
- **high** → §6.1 上线前置闸门 + §6.2 幂等回填兜底 + §8 风险表。
- **medium** → §3 抉择 D fail-closed 设计(账户键真相源 = 数据行 accountType)+ §5 改造点 1/2/6 + §7 fail-closed 回归测试。
