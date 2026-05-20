# 加盟模式架构方案（架构规划 v1）

> 状态：**草案 / 待审批**
> 作者：Staff Engineer Mode
> 日期：2026-05-20
> 前置决策（用户已确认）：
>
> 1. 业务形态 = **区域代理（一加盟商可多校区）**
> 2. 资金流 = **加盟商自收 + 月结分润**（合规路径）
> 3. 数据所有权 = **共有（双向使用）**，加盟商离场时给只读副本
> 4. 小程序品牌策略 = **单一品牌（白牌 SaaS）**

---

## 0. TL;DR（一段话结论）

在现有 `Campus` 之上引入 `Organization`（运营主体）层，把现在所有 Campus 视为「总部直营 Organization」一键回填；新增加盟商类型 Organization；通过 `Campus.organizationId` 让所有业务表（Order/Payment/Student/...）自然按主体隔离；用 **PostgreSQL Row Level Security** 做底层硬隔离防越权；新增 `FranchiseAgreement`（加盟合同）+ `FranchiseSettlement`（月结分润）+ `DataExportJob`（数据导出）三张表满足业务/合规需求；课程 SKU 采用「总部标准 + 加盟商本地覆盖」双层；小程序家长端走单一品牌不分裂。预计 4 个里程碑（M1-M4）共 10-14 周；现有所有数据 zero-downtime 迁移，无破坏性改动。

---

## 1. 现状审计（基础好，不需重做）

| 维度 | 现状 | 评级 |
|---|---|---|
| 校区树形结构 | `Campus` 自引用 `parentId/children` | ✅ 已有 |
| 多法人主体合同 | `Campus.contractCompanyName/LegalRep/SealUrl` | ✅ 已有 |
| 多商户号支付 | `CampusPaymentApp`（每校区独立 wxpay/alipay 配置） | ✅ 关键基础已有 |
| 跨校区用户授权 | `UserCampus` 多对多 + 6 角色 RBAC | ✅ 已有 |
| 行级数据过滤 | 应用层（service 内拼 where）+ super_admin 直通 | ⚠️ 中等强度（缺底层 RLS） |
| 全局 SKU + 校区档位 | `CourseSku` 全局 + `Campus.priceTier` | ✅ 已有 |
| 跨校区报表聚合 | 已有（lessons #173 raw SQL groupBy） | ✅ 已有 |
| 数据所有权概念 | **缺失**（没有"主体"实体） | ❌ 待建 |
| 加盟合同/分润 | **缺失** | ❌ 待建 |
| 数据导出工具 | **缺失** | ❌ 待建 |

**结论**：补 3 张新表 + 1 张关系表 + 全表加 `organizationId` 冗余字段 + 启用 PG RLS + 扩展 RBAC，业务侧零破坏。

---

## 2. 业界对标摘要

| 系统 | 模式 | 关键设计 |
|---|---|---|
| Mindbody（健身/教培 SaaS 巨头） | Multi-tenant + Org Layer | studio → locations 两层；franchise add-on 包含品牌目录、分润、跨店预约 |
| Toast POS（餐饮连锁） | Multi-tenant + Org Layer + RLS | restaurant_group → restaurant 两层；菜单继承+覆盖；分润月结 |
| Lightspeed Retail X-Series | Pool + Silo Hybrid | 小客户 Pool 共享、大客户 Silo 独立库 |
| Shopify Plus（多店） | Organization API | org-level user + per-shop API |
| Supabase（PG SaaS 平台） | Org Layer + PG RLS | 把 PostgreSQL RLS 用到极致，业内标杆 |

**共识**：教育/健身/餐饮加盟 SaaS **都走 Org Layer + RLS**，没有例外。Silo Per Franchise 只在 ≥500 加盟商或强合规场景出现。

---

## 3. 数据模型重构（DBA 视角）

### 3.1 新增三张表 + 一张关系表

```prisma
/// 运营主体（总部 / 加盟商）—— 凌驾 Campus 之上的最顶层
model Organization {
  id            String   @id @default(cuid())
  code          String   @unique @db.VarChar(50)  // 业务编号，如 HQ / FRANCHISE_001
  name          String   @db.VarChar(200)         // 主体名称（"本乐戏剧教育总部" / "珠海区域加盟商-张三"）
  shortName     String?  @db.VarChar(50)
  type          String   @db.VarChar(20)          // direct=总部直营 / franchisee=加盟商
  status        Int      @default(1)              // 1=活跃 0=已解约 / 已到期

  // 法人/财税信息
  legalEntityName String? @db.VarChar(200)        // 法人公司全称
  legalRepName    String? @db.VarChar(100)
  taxId           String? @db.VarChar(50)         // 统一社会信用代码
  contactName     String? @db.VarChar(50)
  contactMobile   String? @db.VarChar(20)
  contactEmail    String? @db.VarChar(200)
  address         String? @db.VarChar(500)

  // 加盟期限 + 品牌
  joinedAt        DateTime?                       // 加盟生效日（direct 类型为公司成立日）
  expiresAt       DateTime?                       // 加盟到期日（direct 为 null）
  brandName       String? @db.VarChar(100)        // 副品牌名（白牌策略下默认 = 总部品牌，不显示）

  // 总部 BD 对接人
  bdManagerUserId String?
  bdManager       User?   @relation("OrgBdManager", fields: [bdManagerUserId], references: [id])

  // 数据所有权约定（共有 / 总部独享 / 加盟商独享，影响离场时数据流向）
  dataOwnership   String  @default("shared") @db.VarChar(20)  // shared / hq_only / franchisee_only

  createdAt DateTime  @default(now())
  updatedAt DateTime  @updatedAt
  deletedAt DateTime?

  campuses          Campus[]
  agreements        FranchiseAgreement[]
  settlements       FranchiseSettlement[]
  dataExports       DataExportJob[]
  users             UserOrganization[]

  @@index([type, status])
  @@map("organizations")
}

/// 加盟合同（一加盟商可多个续约合同）
model FranchiseAgreement {
  id              String   @id @default(cuid())
  organizationId  String
  organization    Organization @relation(fields: [organizationId], references: [id])

  contractNo      String   @unique @db.VarChar(50)
  effectiveFrom   DateTime
  effectiveTo     DateTime
  status          Int      @default(1)            // 1=生效中 0=已终止 2=待签

  // 分润规则
  royaltyRate         Decimal  @db.Decimal(5, 4)  // 0-1，如 0.15 表示 15% 抽分
  royaltyBase         String   @db.VarChar(20)    // gross_revenue（应付总额）/ net_revenue（实收净额）/ tuition_only（学费部分）
  monthlyManagementFee Decimal @default(0) @db.Decimal(12, 2)
  minMonthlyRevenue   Decimal? @db.Decimal(12, 2) // 保底营收（不达标按保底算分润）
  settlementDay       Int      @default(10)       // 每月几号结算上月

  // 合同 PDF
  contractPdfUrl  String?  @db.VarChar(500)
  signedAt        DateTime?

  // 终止理由
  terminatedAt    DateTime?
  terminationReason String? @db.VarChar(500)

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  settlements     FranchiseSettlement[]

  @@index([organizationId, status])
  @@map("franchise_agreements")
}

/// 加盟商月结分润（每月一行）
model FranchiseSettlement {
  id              String   @id @default(cuid())
  organizationId  String
  organization    Organization @relation(fields: [organizationId], references: [id])
  agreementId     String
  agreement       FranchiseAgreement @relation(fields: [agreementId], references: [id])

  periodMonth     String   @db.VarChar(7)         // 2026-05

  // 营收口径快照（基于 Payment.status=10 / Order.status∈{10,20}）
  grossRevenueCents     BigInt @default(0)
  netRevenueCents       BigInt @default(0)        // 扣退款后
  tuitionRevenueCents   BigInt @default(0)
  textbookRevenueCents  BigInt @default(0)

  // 分润计算
  royaltyAmountCents    BigInt @default(0)        // 总部应收
  managementFeeCents    BigInt @default(0)
  totalPayableCents     BigInt @default(0)        // 加盟商应付总部

  // 结算状态
  status          Int      @default(0)            // 0=待生成 1=已生成待确认 2=加盟商已确认 3=已付款 4=争议中 5=已核销
  generatedAt     DateTime?
  confirmedAt     DateTime?
  paidAt          DateTime?
  invoiceNo       String?  @db.VarChar(100)
  invoiceUrl      String?  @db.VarChar(500)
  remark          String?  @db.Text

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@unique([organizationId, periodMonth])
  @@index([status, periodMonth])
  @@map("franchise_settlements")
}

/// 用户-运营主体多对多（一个总部 BD 可对接多个加盟商；加盟商管理员只能挂自家主体）
model UserOrganization {
  id              String   @id @default(cuid())
  userId          String
  organizationId  String
  user            User         @relation(fields: [userId], references: [id], onDelete: Cascade)
  organization    Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  // 主体级角色（与原 Role 正交）
  scopeRole       String   @db.VarChar(50)        // hq_admin / hq_finance / hq_bd / franchisee_owner / franchisee_admin

  createdAt DateTime @default(now())

  @@unique([userId, organizationId])
  @@map("user_organizations")
}

/// 数据导出任务（加盟商离场移交 + 平时合规导出）
model DataExportJob {
  id              String   @id @default(cuid())
  organizationId  String
  organization    Organization @relation(fields: [organizationId], references: [id])

  scope           String   @db.VarChar(50)        // full / students_only / orders_only / range_2026Q1
  format          String   @db.VarChar(20)        // csv / xlsx / json / sqldump
  status          Int      @default(0)            // 0=排队 1=处理中 2=成功 3=失败
  requestedBy     String                          // userId

  filePath        String?  @db.VarChar(500)       // 七牛 Kodo key
  fileSize        BigInt?
  rowCount        Int?
  expiresAt       DateTime?                       // 文件 7 天后自动清理

  errorMessage    String?  @db.Text
  startedAt       DateTime?
  completedAt     DateTime?

  createdAt DateTime @default(now())

  @@index([organizationId, status])
  @@map("data_export_jobs")
}
```

### 3.2 现有表的最小侵入改造

| 表 | 改动 | 说明 |
|---|---|---|
| `Campus` | + `organizationId String`（必填）、+ index | 一次性 migration 回填，把现有 Campus 全部挂到「总部直营 Organization」 |
| `User` | 不动 | 用 `UserOrganization` 关系表表达多主体；老的 `UserCampus` 保持不动（主体内的校区授权） |
| `Order` `Payment` `Student` `Class` `ClassHour` `Refund` `Lead` 等核心业务表 | + `organizationId String`（冗余字段，必填）、+ index | **冗余字段是为了 PG RLS 高效过滤**，不冗余每次都要 join 一层 Campus，查询性能爆炸。冗余值由 DB trigger 或 Prisma middleware 在 insert 时自动从 `campusId` 推导，避免 service 层每处都要写 |
| `CourseSku` | + `organizationId String?`（可空，null = 总部标准） | 总部 SKU 全局可见，加盟商可在本主体内 override 价格/SKU |
| `PaymentApp` | 不动，但 `CampusPaymentApp` 加 `organizationId` 索引 | 加盟商有独立微信/支付宝商户号已天然支持 |

**冗余 `organizationId` 的取舍**：违反范式但**是业界 RLS 多租户的标准做法**（Supabase 文档明确推荐）。否则每查一次都要 `JOIN campuses ON ... WHERE organization_id = ?`，跨表 RLS policy 写起来痛苦且慢。一次性 backfill + insert trigger 保证一致性。

### 3.3 PostgreSQL Row Level Security 开启

为关键 12 张表（Order/Payment/Student/Class/ClassHour/Lead/Refund/Visit/Agreement/Schedule/Attendance/Homework）启用 RLS：

```sql
ALTER TABLE orders ENABLE ROW LEVEL SECURITY;

CREATE POLICY org_isolation_select ON orders
  FOR SELECT
  USING (
    organization_id = current_setting('app.current_org_id', true)::text
    OR current_setting('app.bypass_rls', true) = 'true'
  );

CREATE POLICY org_isolation_modify ON orders
  FOR INSERT WITH CHECK (organization_id = current_setting('app.current_org_id', true)::text);
-- 类似 update/delete
```

应用层在 Prisma 连接初始化时：

```ts
// src/lib/prisma-rls.ts
export async function withOrgScope<T>(orgId: string, fn: () => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.current_org_id', ${orgId}, true)`;
    return fn();
  });
}

export async function withRlsBypass<T>(fn: () => Promise<T>): Promise<T> {
  // 仅供 hq_admin / 定时任务 / 数据迁移使用，严格审计
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.bypass_rls', 'true', true)`;
    return fn();
  });
}
```

**为什么用 RLS 而不只靠应用层过滤**：
- 应用层过滤一行漏掉就泄露，RLS 在 DB 层兜底（深度防御）
- 任意误写 raw SQL 也不会越权
- 与你的 lessons #138「行级过滤反模式」体系一致
- 业界主流（Supabase 推到极致、PostgREST 直接基于 RLS）

**Prisma 兼容性**：Prisma 完全兼容 RLS（issue #2542 早已 close），只需要每次连接 set session variable。生产可用连接池 `pgbouncer` 的 `pool_mode=transaction` 不冲突。

---

## 4. 角色体系扩展

### 4.1 三层用户身份

```
  HQ Layer        总部账号       hq_admin / hq_finance / hq_bd       绑定 Organization(type=direct, code=HQ)
       ↓
  ORG Layer      加盟商账号    franchisee_owner / franchisee_admin   绑定 Organization(type=franchisee)
       ↓
  CAMPUS Layer   校区员工        campus_admin / sales / teacher /     绑定 UserCampus（具体校区）
                                receptionist / finance
```

**关键规则**：
- 一个 `User` 通过 `UserOrganization` 挂到 1-N 个 `Organization`（总部 BD 可对接多个加盟商）
- `UserOrganization.scopeRole` 定主体内职位
- 现有 6 角色（`Role` 表）保留不动，作为**校区层职能角色**
- `super_admin` 重新定义为「平台超管」（=HQ 工程师），与 `hq_admin` 区分
- 加盟商加 `franchisee_owner`（看 Org 全部）+ `franchisee_admin`（看授权校区）

### 4.2 权限矩阵（精简版）

| 权限点 | hq_admin | hq_finance | hq_bd | franchisee_owner | franchisee_admin | campus_admin | sales/teacher |
|---|---|---|---|---|---|---|---|
| 看全公司所有 Org | ✅ | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| 看本 Org 所有 Campus | n/a | n/a | n/a | ✅ | 仅授权校区 | 仅本校区 | 仅本校区 |
| 改加盟合同/分润 | ✅ | ✅ | ❌ | 仅查看 | ❌ | ❌ | ❌ |
| 看跨 Org 报表 | ✅ | ✅ | ✅（汇总口径） | ❌ | ❌ | ❌ | ❌ |
| 数据导出本 Org | ✅ | ✅ | ❌ | ✅ | ❌ | ❌ | ❌ |
| 数据导出他 Org | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ❌ |
| 配置 PaymentApp | ✅ | ✅ | ❌ | ✅（仅本 Org） | ❌ | ❌ | ❌ |

### 4.3 行级过滤升级

现有 `getDataScope()` 在拼 where 时只看 `campusId`，需扩展为：

```ts
function getOrgScope(session): { orgIds: string[] | "all", campusIds: string[] | "all" }
```

- `hq_*` 角色返回 `orgIds: "all"`
- `franchisee_*` 角色返回该用户授权的 `orgIds[]`
- 校区角色返回该用户授权的 `campusIds[]`（orgIds 派生）

API 层之后的查询走 `withOrgScope(orgId)` 包装，自动激活 RLS。

---

## 5. 资金流与分润月结

### 5.1 资金流（合规路径）

```
家长 ─[微信/支付宝]→ 加盟商商户号（CampusPaymentApp）→ 加盟商对公账户
                                                            │
                                                            ▼ 每月 N 号
                                              FranchiseSettlement 生成
                                                            │
                                                  加盟商核对 → 确认
                                                            │
                                              加盟商转账给总部（应付分润+管理费）
                                                            │
                                              财务标记 settlement.status=5（核销）
```

**关键合规点**：
1. **不碰二清**：钱永远不进总部账户，避开央行红线
2. **每笔订单实时入加盟商账户**：复用现有 `CampusPaymentApp`，零改造
3. **总部只在月度对账时介入**：自动跑分润计算 cron + 加盟商在系统内确认 + 线下/线上银行付款

### 5.2 分润计算

每月 1 号凌晨（复用 BullMQ Cron 体系，对齐铁律 20）：

```ts
// src/lib/jobs/definitions/franchise-monthly-settlement.ts
{
  name: "franchise-monthly-settlement",
  schedule: { cron: "0 2 1 * *" },     // 每月 1 号 02:00
  description: "为每个活跃加盟商 Org 生成上月分润对账单",
  owner: "finance",
  handler: async () => {
    const orgs = await prisma.organization.findMany({
      where: { type: "franchisee", status: 1 },
    });
    for (const org of orgs) {
      await generateMonthlySettlement(org.id, lastMonth());
    }
  },
}
```

营收口径：基于 `Payment.status=10 + Order.status∈{10,20}` 聚合（与 lessons 中报表 reconciledOrderCount 口径一致），按 `royaltyBase` 字段决定底数（gross/net/tuition_only）。

### 5.3 分润 UI

新增页面 `/admin/franchise/settlements`，权限 `hq_finance / franchisee_owner` 双视角：
- 总部视角：所有加盟商月结列表 + 异常营收对比（同比/环比 ±20% 告警）
- 加盟商视角：仅看自家月结 + 确认/异议按钮

---

## 6. 数据共有 + 离场移交

### 6.1 平时数据可见性

- 加盟商 `franchisee_owner` 看自家全部业务数据（学员/订单/课时）
- 总部 `hq_admin / hq_finance` 看全部 Org 数据（基于运营/合规需要）
- 双方都不能 hard-delete 学员（仅 soft-delete），合同明文保留

### 6.2 离场移交流程

1. 总部财务在系统标记 `FranchiseAgreement.terminatedAt`
2. 触发 cron `franchise-termination-handler`：
   - 自动创建 `DataExportJob`（scope=full, format=xlsx + sqldump）
   - 异步导出到七牛 Kodo（`franchise-exports/{orgId}/{date}.zip`，签名 URL 7 天有效）
   - 邮件/短信通知加盟商下载
3. 数据冻结：`Organization.status=0`，加盟商账号 30 天后强制下线
4. 学员转移（如有）：管理员通过 `StudentCampusTransfer` 把学员转到新 Campus
5. 历史数据保留 5 年（财税合规），过期自动归档到 Kodo 低频存储

### 6.3 学员侧体验

- 单一品牌小程序，家长侧无感知（学员仍能查询历史课时/上课记录）
- 教师/销售账号被同步停用，由总部派接替人员

---

## 7. 课程与 SKU 双层

### 7.1 总部标准 + 加盟商覆盖

```
CourseSku
├── organizationId = null              ← 总部标准（全平台可见可下单）
└── organizationId = <franchisee_id>   ← 加盟商本地覆盖（仅本 Org 校区可下单）
```

**继承规则**：加盟商创建本地 SKU 时基于总部标准复制一份并允许覆盖（价格、教材、课时数、季节性）。

**冲突处理**：加盟商不能删除总部 SKU，只能"屏蔽"（新增 `OrgSkuVisibility` 表，但 v1 不做，留 v2）。

### 7.2 优惠政策同理

`DiscountPolicy` 加 `organizationId?`，总部默认政策（如二胎子女）全平台生效，加盟商可自定义本地政策。

---

## 8. 小程序家长端（单一品牌策略）

按用户决策走**单一品牌白牌 SaaS**，技术上：
- 一个微信小程序、一个 AppId、一个支付商户号
- 学员关联 Campus 关联 Organization，后端在查询时 RLS 自动过滤
- 家长侧 UI 完全统一，**不显示加盟商品牌名**
- 通知模板（WechatNotification）使用总部模板 ID，落款统一品牌
- 唯一在小程序露出 Organization 的地方：**家长合同 PDF**（必须显示具体加盟商法人信息以满足合规），通过 `Campus.contractCompanyName` 已实现

---

## 9. 迁移路径（Zero-Downtime）

**M0 准备（1 周）**
- 写 migration `20260520xxxxxx_add_organization_layer`：建 4 张新表 + 各业务表加 `organizationId` 列（**nullable**，先不加 NOT NULL）
- 写 backfill 脚本：创建 `Organization(code=HQ, type=direct)`，扫所有 Campus 设 `organizationId=<HQ>.id`，扫所有业务表回填 `organizationId`
- `db:check-drift` 校验通过

**M1 数据层（2-3 周）**
- 触发 backfill（生产/开发分别跑）
- 二次 migration 把 `organizationId` 改成 NOT NULL + 加 index
- Prisma middleware：insert 时自动从 `campusId` 推导 `organizationId`
- 启用 PG RLS（先在影子环境验证，再生产灰度）

**M2 应用层（3-4 周）**
- 扩展 `getOrgScope` + 所有 service 层 wrap `withOrgScope`
- 加 `UserOrganization` 关系 + RBAC 扩展
- 加 hq/franchisee 用户体系 UI（设置 → 加盟商管理）
- 加 FranchiseAgreement CRUD UI

**M3 财务体系（2-3 周）**
- 分润计算 BullMQ 任务
- FranchiseSettlement UI（总部 + 加盟商双视角）
- 邮件/微信通知

**M4 数据移交 + 收尾（2 周）**
- DataExportJob + 七牛 Kodo 异步导出
- 加盟商离场流程 UI
- 文档 + 培训材料
- Playwright A/B 双轨对比验证（关键路径 1:1 还原）

**总计**：10-14 周

---

## 10. 风险与回退

| 风险 | 等级 | 缓解 |
|---|---|---|
| PG RLS 性能（大表全表 policy 检查） | 中 | `organizationId` 加 index，policy 走 index scan；先在 dev 用 EXPLAIN 验证 |
| 冗余字段一致性（trigger/middleware 漏） | 中 | DB trigger 兜底 + 每周对账 cron 校验 `organizationId == campus.organizationId` |
| 现有报表 SQL 不感知 Org | 中 | 所有 raw SQL 必须改用 `withOrgScope`，code review 强制 |
| 加盟商不接受月结口径 | 高（业务） | 营收口径在合同中明文，UI 提供明细可下钻 |
| 数据共有 → 加盟商对学员二次营销骚扰 | 中（合规） | 学员退出后自动从所有 Org 删除（已有 deletedAt 机制） |
| super_admin 语义变化破坏现有代码 | 中 | 阶段性把现有 super_admin 全部映射为新 hq_admin，行为不变 |

**回退方案**：所有改动通过 feature flag 控制：
```
ENABLE_ORG_LAYER=true
ENABLE_RLS=true
ENABLE_FRANCHISE_SETTLEMENT=true
```
任何一个关掉系统降级为现状行为，30 分钟可回滚。

---

## 11. 不在本期范围（明确排除）

避免范围蔓延，以下功能 v1 不做，留 v2/v3：

- [ ] 加盟商品牌定制（白牌策略已确定不做）
- [ ] 多小程序 / 独立 AppId
- [ ] 加盟商自助开通流程（v1 只支持总部后台手工开通）
- [ ] 在线签约 / 电子合同 SDK 接入（v1 用 PDF 上传）
- [ ] 跨 Org 学员转校（v1 仅支持同 Org 内 `StudentCampusTransfer`）
- [ ] Org 级别 SKU 屏蔽（v1 仅支持本地新增覆盖）
- [ ] 分润自动代扣（v1 加盟商手动转账）

---

## 12. 验证计划

按 INSTRUCTIONS.md §5.4 + CLAUDE.md 铁律 18：
- **单元测试**：分润计算函数 100% 覆盖（多档分润、保底、退款冲销）
- **集成测试**：`withOrgScope` 包装下的 Order/Payment/Student CRUD 跨 Org 越权返回空集
- **Playwright E2E**：3 角色 × 2 Org 的访问矩阵（hq_admin 看 2 Org / franchisee_owner_A 只看 Org_A / franchisee_owner_B 只看 Org_B）
- **A/B 双轨**：旧系统无法对比（旧系统无加盟概念），改为「现状 vs 启用 Org Layer 后」同步操作对比，确保直营业务零变化
- **生产灰度**：先在 dev 跑 4 周，prod 启用 feature flag = false 部署，确认无报错后切 true，再观察 1 周

---

## 13. 决策汇总（用户已确认）

| 决策点 | 选择 | 影响 |
|---|---|---|
| 业务形态 | 区域代理（一加盟商多校区） | 必须引入 Organization 层 |
| 资金流 | 加盟商自收 + 月结分润 | 复用 CampusPaymentApp + 新建 FranchiseSettlement |
| 数据所有权 | 共有（双向） | 新建 DataExportJob + 合同明文约定 |
| 小程序品牌 | 单一品牌（白牌） | 不做多 AppId，UI 不显示加盟商品牌 |

---

## 14. 强制审批卡点

按 INSTRUCTIONS.md §5.5 与 CLAUDE.md 铁律：

> **本方案为草案，等待用户明确批准后方可开始编写代码。**
> 待批准事项：
> 1. 整体方案 B（Organization 层 + PG RLS）是否拍板？
> 2. 数据模型 3.1 节四张新表的字段是否需要增删？
> 3. M1-M4 阶段拆分是否接受？是否需要先做 PoC 再拍板？
> 4. 是否同意 `super_admin` 语义重定义为 `hq_admin`？
> 5. 是否需要补充我没考虑到的业务场景？
