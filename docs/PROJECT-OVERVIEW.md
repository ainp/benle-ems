# EMS 项目总览 / 交接手册（PROJECT OVERVIEW）

> 目标读者：**新接手本项目的工程师**。读完本文应对「这是什么系统、技术栈、架构、数据模型、核心业务、部署运维、当前进度、待办」形成完整心智模型，并能独立把项目跑起来、做出第一个安全改动。
> 维护：本文是**导航与全景**，细节散落在 `docs/` 与 `tasks/` 下的专题文档（文末有完整文档地图）。
> 最后更新：2026-06-14。

---

## 0. 一分钟速览

| 维度 | 事实 |
|---|---|
| **是什么** | 多校区**教务管理系统（EMS）**，本乐戏剧教育内部 B2B 后台 + 家长/教师微信小程序。逆向旧系统并重构。 |
| **谁在用** | 总部 + 15 校区的：超管 / 校区管理员 / 销售 / 教师 / 财务 / 前台；家长与教师（小程序）。 |
| **技术栈** | Next.js 15（App Router）+ React 19 + TS 5.7 / Prisma 6 + PostgreSQL 16 / shadcn-ui + Tailwind v4 / Taro 小程序。 |
| **部署** | 海外 VPS（`42.193.173.31`）单机 Docker Compose，Caddy + Let's Encrypt HTTPS，Cloudflare 前置。域名 `ems.ben-le.cn`。 |
| **生产状态** | **已上线运营**（2026-04-18 部署，04-25 启用 HTTPS）。数据处于「**试迁移 + 真实使用**」并行期。 |
| **代码规模** | 80+ Prisma 模型 / 96 service / 64 lib / 257 API route / 265 验证脚本 / schema 2755 行。 |
| **旧系统** | 芋道(yudao) MySQL + Vue3/ElementPlus，API `https://api.beloveddrama.com/admin-api/`。数据迁移自它。 |
| **AI 协作规范** | 根目录 `CLAUDE.md`（工程模式）+ `INSTRUCTIONS.md`（技术铁律）+ `tasks/lessons.md`（298 条踩坑教训）。 |

---

## 1. 业务背景

本乐戏剧教育是一家**线下戏剧教育机构**，按校区运营，有总部（HQ，直营）与加盟商两类主体。核心业务链：

**线索获客 → 跟进/到访 → 报名下单 → 支付/对账 → 签合同 → 排班上课 → 考勤课消 → 续费/退费/转期 → 报表分析**

系统要同时支撑：
- **销售域**：线索池、跟进、到访、转介绍、校英（跨校区校友查询）。
- **交易域**：订单、商品（课程 SKU）、优惠政策、支付（线下/微信/支付宝多商户）、退费、转期、合同 PDF、定金钱包。
- **教务域**：班级、排课、考勤、补课、作业（含图片批注）、课时账户。
- **财务域**：对账、退款审批、在途资金、加盟分润清算、报表。
- **多租户**：HQ 直营 + 加盟商，应用层 org 过滤 + DB 层 PG RLS 双重隔离。
- **小程序**：家长看通知/作业/合同签署，教师批作业/排课，审批人审批，销售看校英。

---

## 2. 技术栈全景（精确版本）

> 选型受 `INSTRUCTIONS.md` 与 `CLAUDE.md` 的「架构铁律」约束：自建优先、不重复造轮子、面向中国大陆网络优化。

### 2.1 核心框架
| 层 | 技术 | 版本 | 说明 |
|---|---|---|---|
| 前端框架 | Next.js | 15.1（App Router, standalone 输出） | SSR + RSC + API routes 一体 |
| UI 运行时 | React | 19.0 | |
| 语言 | TypeScript | 5.7（strict） | |
| ORM | Prisma | 6.2 | **唯一** DB 访问层；禁手写 SQL 迁移 |
| 数据库 | PostgreSQL | 16 | 自建 Docker，含 **RLS 行级安全** |
| 表单/校验 | react-hook-form + Zod | 7.54 / 3.24 | 所有表单走 RHF + zod schema（`src/schemas/`） |
| UI 组件 | shadcn/ui（Radix） + Tailwind | Radix 1.x / Tailwind **v4** | 组件在 `src/components/ui/` |
| 客户端状态 | Zustand | 5.0 | 如 tab store |
| 表格 | TanStack Table | 8.20 | `src/components/data-table/` |
| 图表 | Recharts | 3.8 | 报表/首页 widget |
| Toast | sonner | 1.7 | |
| 富文本 | TipTap | 3.22 | 作业内容编辑/渲染 |

### 2.2 后端能力
| 能力 | 技术 | 说明 |
|---|---|---|
| 认证 | next-auth v5（Auth.js, Credentials） | 账号密码；生产微信登录为预留接入点 |
| 小程序鉴权 | jose（JWT） | `src/lib/mini-auth.ts`，自签 mini JWT |
| 定时任务 | BullMQ 5.76 + ioredis 5.10 + Redis 7 | 见 §11；单一真理源 `docs/cron-catalog.md` |
| 搜索 | Meilisearch 0.55（服务端 v1.11） | 中文分词；`src/lib/meilisearch.ts` |
| 文件存储 | 七牛云 Kodo（qiniu 7.12） | **私有 Bucket + CDN 直签**；R2 已废弃。`src/lib/qiniu.ts` |
| PDF 生成 | PDFKit 0.18 + puppeteer-core + browserless/chromium | 合同 PDF / 报表 PDF |
| 密码哈希 | bcryptjs | |
| 导出 | exceljs / xlsx | 数据导出 |
| 密钥管理 | SOPS（`.sops.yaml`） | env 加密为 `*.enc` 入库；明文 `*.local` 不入库 |

### 2.3 小程序（`ems-mini/`）
- **Taro** 框架（React 语法）编译到微信小程序。
- 页面：`workbench`（角色工作台）/ `settings` / `homework` / `approval` / `leads` / `schoolin` / `notifications` / `agreement`（签署）/ `login`。
- ⚠️ **前端代码部分功能尚未发布**（见 `docs/pending-iterations-audit.md` P0-2）。

---

## 3. 系统架构（容器与网络）

### 3.1 生产容器（`docker-compose.prod.yml`，6 个）
| 容器 | 镜像 | 职责 |
|---|---|---|
| `app-claude` | `ems-app:latest`（自建镜像，Next standalone） | 主应用 |
| `postgres-claude` | `postgres:16.4-alpine` | 主数据库（含 RLS policy + `ems_app` 非 superuser 业务连接） |
| `meilisearch-claude` | `getmeili/meilisearch:v1.11` | 搜索 |
| `redis-claude` | `redis:7-alpine`（requirepass + AOF） | BullMQ 队列 |
| `chromium-claude` | `ghcr.io/browserless/chromium` | PDF 渲染（无头浏览器） |
| `caddy-claude` | `caddy:2.8-alpine` | 反代 + 自动 HTTPS（Let's Encrypt），HTTP 308→HTTPS，HSTS preload |

### 3.2 网络与访问
- 公网入口：Cloudflare → Caddy(`caddy-claude`) → `app-claude:3000`。域名 `ems.ben-le.cn`。
- CDN：`cdn.ems.ben-le.cn`（七牛，作业/凭证/合同附件直签直发）。
- 容器间走 Docker 内网（`postgres-claude:5432` / `redis-claude:6379` / `meilisearch-claude:7700` / `chromium-claude:3000`）。
- 裸 IP `:21300` 已下线，仅 `127.0.0.1` 内网可达。

### 3.3 开发容器（`docker-compose.dev.yml`）
| 容器 | 端口（宿主→容器） | 备注 |
|---|---|---|
| `app-claude`（node:20-alpine） | `20300:3000` | **NODE_ENV=production**，bind-mount 项目目录 |
| `postgres-claude`（pg16-alpine） | `20432:5432` | |
| `meilisearch-claude` | `20700:7700` | |
| `redis-claude` | `127.0.0.1:26379:6379` | 仅环回 |
| `chromium-claude` | `127.0.0.1:20800:3000` | 仅环回 |
| `tunnel-claude`（cloudflared） | — | dev 也有 Cloudflare Tunnel |

> ⚠️ **dev 容器是 prod 完整镜像构建方式**（非 `next dev`），改代码必须 `docker restart app-claude` 重新 build，否则静态资源错位导致页面裸奔/401。详见 §14 与 lessons #141 / #294。

---

## 4. 代码仓库结构

```
claude/
├── src/
│   ├── app/                      # Next App Router
│   │   ├── (auth)/               # 登录等
│   │   ├── (dashboard)/          # PC 后台主体（见下）
│   │   ├── (public)/             # 公共页（如合同签署）
│   │   ├── admin/                # 部分管理页
│   │   ├── api/                  # 257 个 API route
│   │   ├── change-password/
│   │   ├── fonts/  globals.css  layout.tsx
│   ├── components/               # 业务组件 + ui/（shadcn）+ data-table/ + home/widgets
│   ├── services/                 # 96 个领域服务（业务逻辑全在这层）
│   ├── lib/                      # 64 个基础设施模块（auth/rls/prisma/qiniu/jobs/...）
│   ├── schemas/                  # Zod 校验 schema
│   ├── hooks/   types/           # React hooks / 全局类型
│   ├── middleware.ts             # 路由中间件
│   └── instrumentation.ts        # 启动钩子（如 BullMQ scheduler 注册）
├── prisma/
│   └── schema.prisma             # 2755 行，80+ model；migrations/
├── ems-mini/                     # Taro 微信小程序
├── scripts/                      # 296 文件：migrate-legacy/(迁移) + 265 verify-*(验证)
├── docs/                         # 专题文档（见文末文档地图）
├── tasks/                        # 规划/复盘/教训（todo.md, lessons.md, plan_*.md）
├── docker-compose.{dev,prod}.yml  Dockerfile  Caddyfile  deploy.sh
└── CLAUDE.md  INSTRUCTIONS.md  AGENTS.md
```

### 4.1 `(dashboard)` 页面分组（PC 后台）
`home`（角色驱动首页）· `marketing`（线索）· `students`（学员）· `schoolin`（校英）· `orders`（订单）· `products`（商品/SKU）· `classes`（班级排课）· `class-hours`（课时）· `remedials`（补课）· `finance`（财务/对账/退款）· `reports`（报表：exec/sales/teaching/finance）· `notifications` · `settings`（系统设置/字典/收款账户）· `admin`（加盟/jobs 等）。

### 4.2 分层约定（重要）
- **`services/`** = 业务逻辑唯一所在。API route 只做鉴权 + 解析 + 调 service + 包装响应。
- **`lib/`** = 横切基础设施（鉴权、RLS、prisma 扩展、第三方 SDK 封装、jobs、PDF、env）。
- **`schemas/`** = Zod 输入校验，前后端共用。
- 服务层多按域拆细文件（如 `order-*.service.ts`、`report-*.service.ts`、`finance-*.service.ts`、`schedule.*`）。

---

## 5. 数据模型全景（80+ 模型，按域分组）

> 完整定义见 `prisma/schema.prisma`。下表是导航。

| 域 | 关键模型 |
|---|---|
| **组织/加盟** | `Organization`(direct/franchisee) · `FranchiseAgreement` · `FranchiseSettlement` · `UserOrganization`(scopeRole) · `InterEntitySettlement`(跨实体清分台账) |
| **校区/用户/权限** | `Campus` · `User` · `Role` · `UserRole` · `UserCampus` · `UserTransfer` |
| **字典** | `SchoolDict`(学校字典) · `Dictionary`(通用字典) |
| **线索** | `Lead` · `FollowUp` · `Visit` · `Referral` |
| **学生** | `Student` · `StudentDetail`(校英归一化字段) · `StudentTag` · `StudentFace` · `StudentModifyRequest` · `CampusSchool` · `SchoolInAuditLog` · `SearchAuditLog` |
| **课程/商品** | `CourseCategory` · `Course` · `CourseSku`(seasonality/isAnnualPlan) · `CourseSkuPeriodTemplate` · `Goods` · `Combination` · `CombinationSku` |
| **订单/支付** | `Order` · `OrderStatusLog` · `OrderItem` · `OrderItemPeriod`(期) · `PeriodTransfer`(转期) · `Payment` · `Refund` · `Deposit`(定金钱包) |
| **支付商户** | `PaymentApp` · `CampusPaymentApp` · `MerchantAccount`(per campus+channel) · `CampusQrCode`(应急码) · `SupervisePay`(监管账户) · `PayNotification` · `ReconciliationRecord` |
| **合同** | `Agreement`（含签名快照 + PDF URL） |
| **优惠** | `DiscountPolicy`(招新/续费 + 校区档位 + tier 子表) · `OrderDiscount` · `DiscountLog` · `CouponTemplate/Plan/Coupon` · `PromotionCode` |
| **教务** | `Classroom` · `Class`(season/seasonYear/createdBy) · `ClassStudent` · `ClassTeacher` · `ClassTag` · `Schedule`(排课) · `Attendance`(考勤) · `Remedial`(补课) |
| **作业** | `Homework` · `HomeworkStudent` · `HomeworkAttachment`(矢量批注 + 合成 PNG) |
| **课时** | `ClassHour`(课时账户) · `ClassHourAdjust`(调整审批) · `ClassHourLedger`(流水) |
| **审批** | `OrderApproval` · `AuditRule` |
| **通知** | `WechatNotification` · `Notification`(站内) · `OutboxEvent`(事件外发) |
| **小程序** | `MemberUser`(家长/会员，一手机号多家长) · `BadgeRecord` |
| **系统** | `SystemSetting` · `SystemConfig`(k-v，如续费门槛/销售月目标) · `Holiday` · `HolidayPresetSource` · `MetricsDaily` · `ShadowCompareLog` · `DataExportJob` |

---

## 6. 核心状态机（接手必背）

这是系统**最易出错、改动风险最高**的部分。资金安全相关，改前务必读 `docs/order-operations-guide.md`（152KB 操作手册）+ lessons 相关条目。

### 6.1 订单状态 `Order.status`
```
0  待支付  ──支付──▶  5 已支付待对账  ──财务对账──▶  10 已对账
                                                          │
                          ┌──────取消──────┐              ├──整单退/按期全退──▶ 40 已退费（终态）
                          ▼                ▼              │
                       30 已取消（终态）  ◀──────────────┘（取消亦可达）
```
- `0` 待支付 · `5` 已支付待对账（线下凭证待审 / 微信支付宝 T+1） · `10` 已对账 · `30` 已取消 · `40` 已退费。
- **三支付路径统一 `0→5→10`**：offline / wechat / alipay。回调含「防复活」守卫（取消后晚到回调→`payment.callback_after_cancel` 告警）。
- **报表口径**（见 `report-finance-*.service.ts`）：客户视角 `paidOrderCount` 含 5/10/20；财务视角 `reconciledOrderCount` 仅已对账营收 `status∈{10,20}`；`40` 移出营收口径。

### 6.2 支付状态 `Payment.status`
`0` 未支付（历史） · `5` 已支付待对账（线下创建即 5，lessons #132） · `10` 已对账 · `20` 已退款 · `30` 关闭。
- `reviewStatus`：线下凭证审核（1 通过 / 3 对账异常）。
- 多商户：`payeeAccountId` / `payeeCampusId` / `payeeOrgId` 记录实际收款账户（≠ 记账归属）。

### 6.3 退款类型 `Refund.refundType`（共用一套财务审批列表）
| 值 | 语义 |
|---|---|
| 1 | 按课时退 |
| 2 | 按期退（两步审批） |
| 3 | 整单退（多期 SKU 一键退） |
| 4 | 转期差价降级退（春秋↔寒暑 downgrade） |
| 5 | 审批拒退（审批被拒但客户已扣款的死锁闭环） |
| 6 | 对账金额不符退款（对账异常三出口之一） |
- `Refund.status`：`0` 未打款（仅记账）/ `10` 已打款。**在线退款 API 已在 lib 实现但业务流未接**（见待办 P1-1），目前实际打款靠线下。

### 6.4 对账异常三出口（refundType=6 体系）
财务标记「对账异常」(reviewStatus=3) 后三条出口：① 误判→重新通过（reapprove，5/10→10）② 金额不符→退款(refundType=6) ③ 丢账→关闭(close-lost, →30)。offline 也走此三出口（v3.6）。

### 6.5 转期（PeriodTransfer）
春秋↔寒暑自动差价：downgrade 走 Refund(type=4) 财务审批；upgrade 锁补差订单（fake OrderItem，不污染 ClassHour）；same 立即生效。已消耗课时支持「拆期补满」（Phase 7：原期缩水到已消耗 + 新建满课时补满期）。

---

## 7. 权限与多租户模型

### 7.1 RBAC（`src/lib/permissions.ts`）
**6 个 `role.code`**（`user_roles` 表）：`super_admin` / `campus_admin` / `sales` / `teacher` / `finance` / `receptionist`。
- 权限矩阵：`hasPermission(roles, permission)`；API 用 `withAuth({ permission })` 守卫。
- 角色权限矩阵详见 `docs/role-permission-matrix.md`。

### 7.2 加盟 scopeRole（`user_organizations` 表，正交存在）
**5 个 scopeRole**：HQ 层 `hq_admin` / `hq_finance` / `hq_bd`；ORG 层 `franchisee_owner` / `franchisee_admin`。
- 经 `getEffectiveRoles()` **投影**成等价 role.code 进入权限判定：`hq_admin→super_admin` / `hq_finance→finance` / `hq_bd→sales`。
- **ORG 层不投影**（防 per-org 角色被错升为全局，Codex review #187）；加盟商内由专属 `franchise:*` 权限点 + 行级 orgScope 治理。

### 7.3 三层数据隔离（防越权核心）
1. **RBAC 权限点**：能否调某 API。
2. **应用层行级过滤**：service 内按 `ctx.userId`（销售/教师锁自己）+ `orgScope`（org 边界）过滤。
3. **PG RLS（M2.6，阶段 0-7 全 prod 上线）**：DB 层 policy + 业务连接走**非 superuser `ems_app`**（`docker-compose.prod.yml:146`），无上下文裸查 deny-by-default。隔离执行点 = prisma 扩展 hook 注入 `SET LOCAL ROLE ems_app` + org 上下文。详见 `tasks/plan_m26_rls.md`。
   - ⚠️ **排查 RLS 库数据用裸 prisma 会被 deny 误导为 0 行**，须用 superuser(`ems`/`ems_prod`，rolbypassrls) 绕过（lessons #209）。

### 7.4 首页角色（`src/lib/home-role.ts`）
6 个视图 `admin/campus/finance/sales/teacher/reception`，按「管理层 > 执行层」优先级取首角色，各有独立路由 `/home/{role}` + 真实数据驱动 widget。

---

## 8. 核心业务模块导览

> 每个模块 = 一组 service + API route + 页面。按业务链顺序。

1. **线索（marketing）**：`lead.service` / `lead-board.service` / `follow-up.service`。线索池分桶（未跟进/今日/...）、跟进、到访(`Visit`)、转介绍(`Referral`)。规划见 `tasks/plan_lead_board.md`、`research_leads.md`。
2. **校英 SchoolIn（schoolin）**：`schoolin.service` / `schoolin-audit.service`。销售跨校区查「同校同班」校友（显式突破行级过滤，字段最小化 + 审计日志）。lessons #155。
3. **学员（students）**：`student` 相关 service（注意 student.service 实际拆分在多文件）。含改资料审批 `StudentModifyRequest`、人脸 `StudentFace`、校英归一化字段 `StudentDetail`。
4. **商品/课程（products）**：`course.service` / `course-spu.service` / `course-category.service` / `goods.service` / `combination.service`。**双课程体系**：rolling（不分季节）vs seasonal（春/夏/秋/寒 × 学年），由 `lib/course-mode.ts` 推导。
5. **优惠（settings 下）**：`discount-policy.service` / `discount-eligibility` / `promotion.service` / `coupon.service`。**优惠政策 v2**：招新/续费业务类型 + 校区档位 + 续费阶梯(tier) + applyTo(tuition/textbook/all 跨学费教材减免)。规划 `tasks/plan_discount_policy_v2.md`。
6. **订单（orders）**：`order-crud` / `order-price*` / `order-query` / `order-approval` / `order.service`。下单、定价引擎（季节权重摊分 + 优惠分摊）、审批。**最复杂的域**。
7. **支付（finance）**：`finance-payment.service`（创建支付/对账/收款账户轮换）。**多商户在线支付已上线**：per-账户凭证(`lib/wechat-pay.ts`/`lib/alipay.ts` 读 `MERCHANT_{ref}_*`) + accountId 回调路由 + `resolvePayeeAccount` 轮换 + 清分台账(`lib/inter-entity-settlement.ts`)。规划 `tasks/plan_payment_multi_merchant.md`、`docs/payment-*.md`。
8. **退费/转期**：`finance-refund.service` / `period-transfer.service`。见 §6.3/6.5。操作手册 `docs/order-operations-guide.md`。
9. **合同（agreement）**：`agreement.service` / `agreement-generator` / `agreement-pdf.service` / `pdf-render.service`。家长扫码签署（公共页 + 小程序），签名快照 + PDF(PDFKit/chromium)。研究 `tasks/research_contract.md`。
10. **课时（class-hours）**：`class-hour.service` / `class-hour-balance` / `class-hour-query` / `class-hour-adjust` / `class-hour-generator`。课时账户(`ClassHour`) + 流水(`ClassHourLedger`) + 调整审批。
11. **教务（classes/remedials）**：`class.service` / `schedule.*`(queries/mutations/helpers) / `schedule-attendance` / `remedial.service` / `classroom.service`。班级、排课、考勤、补课、教室。规划 `tasks/plan_p8_teaching.md`。
12. **作业（小程序为主）**：`homework.service` / `homework-notification.service`。富文本作业 + **图片批注双轨**（矢量 JSON + 合成 PNG，双端可批注）。lessons #151-153。
13. **报表（reports）**：`report-*.service`（exec/sales/teaching/finance + PDF 周/月/年报）。规划 `tasks/plan_reports.md`、`research_finance.md`。
14. **加盟（admin/franchise）**：`franchise-*.service`（agreement/settlement/dashboard/revenue-anomaly）。分润清算 + 营收异常。规划 `tasks/plan_franchise.md`。
15. **通知**：`notification.service`(站内) + `WechatNotification` + `OutboxEvent`（事件外发，告警停留日志级，不接入 Sentry）。微信通知迁移共存方案 `docs/wechat-notify-migration-coexistence.md`（讨论中）。
16. **搜索**：`search-*.service` + `lib/meilisearch.ts`，中文分词。
17. **数据导出**：`data-export.service` + `DataExportJob`（异步任务 + 下载）。

---

## 9. 数据迁移工程（重大专题）

旧系统（芋道 MySQL）→ 新系统（PostgreSQL）。**这是项目的一条主线，至今仍在进行。**

### 9.1 架构
- 脚本目录 `scripts/migrate-legacy/`，阶段化：`01`组织校区 · `02`用户 · `03`学生 · `04`线索 · `05`订单/转介绍 · `06`支付/产品/教室/课时 · `07`会员 · `08a-08f`班级/排课/考勤/期-班反向回填。
- **幂等**：idmap（`_idmap/`）+ DB 自然键双层，所有脚本可重跑（这是切换 SOP 的前提）。
- 编排器 `migrate-all.ts` / `migrate-campus.ts`；校区配置 `campus-config.ts`。

### 9.2 进度（prod 实况）
- 组织/用户/学生/线索/订单/支付/合同/产品/教室/课时：**已迁**（订单 1901、学生 1081 等，详见 `tasks/migration_feasibility_conclusion.md`）。
- **班级/排课/考勤（Phase 8）**：曾判「不可迁」后被推翻，**15 校区全量 prod 上线**（班级 1730+143 / 考勤 337899+39416）。
- 校区直营/加盟归属规则：见记忆 `campus-direct-vs-franchise`。

### 9.3 ⚠️ 尚未做：正式切换
当前是「**试迁移**」——旧系统仍在写，存在**增量漂移**（快照后每天新增数据）。正式切换 SOP 已写好（`tasks/plan_migration_cutover_sop.md`：冻结旧系统→全链重跑补漂移→校验→切流量），**待执行**。这是走向全量生产的 P0。

### 9.4 关键文档
`tasks/plan_data_migration.md`（主计划）· `sop_campus_migration.md`（单校区 SOP）· `plan_migration_toolkit.md` · `plan_migration_review_system.md` · `review_migration_silent_drops.md`（静默丢数盘点）· `scripts/migrate-legacy/README.md`。
> 试迁移前把环境清空到「空库 + 全新密钥」干净态：**`docs/fresh-start-reset/`**（从零重置 Runbook）。

---

## 10. 关键工程纪律（铁律 + 致命陷阱）

> 违反这些会直接搞坏 dev 或 prod。**接手第一天必读。**

1. **禁 `npm run db:push`**（已硬禁用退 1）。所有 schema 改动走 `db:migrate` 生成 migration。应急才 `db:push:force`。（lessons #139）
2. **schema 漂移强制校验**：改 schema 后跑 `npm run db:check-drift`（shadow DB diff），必须「✅ 完全一致无漂移」。3-way 对齐 schema↔dev↔prod。（lessons #140）
3. **dev 改代码必须 `docker restart app-claude`**：dev 容器是 prod 构建方式（非 next dev）+ bind-mount，宿主机另跑 `next build` 会污染运行中容器导致静态资源 400 / 页面裸奔 / session 设不上 401。（lessons #141 / #294）
4. **迁移代码一改就全链重迁**：db-reset + 重跑；**dev 须是 prod 完整镜像**（不是 seed.ts）。（记忆 `reset-remigrate-on-code-change`）
5. **RLS 排查用 superuser**：业务连接是非 superuser `ems_app`，裸查被 deny 误导为 0 行；调试真实数据用 `ems`/`ems_prod`。（lessons #209）
6. **密钥走 SOPS**：明文只在 `.env.*.local`（gitignore），加密 `*.enc` 入库。**绝不创建 `.env.local`**，dev 用 `.env.development.local`。
7. **deploy.sh 的 env 覆盖陷阱**：ssh-deploy 曾整文件 scp 覆盖 prod `.env.production.local` 清空 30 个密钥（lessons #168）。改部署脚本务必谨慎。
8. **验证凭证**：脚本绝不硬编码密码，走 test-creds helper（`adminPass()` 等）+ `.env.test.local`；selector 用 placeholder。（记忆 `claude-runs-all-verification`）
9. **任何功能/代码改动先提方案获同意再做**；现有测试数据和密码逻辑不擅改，只增不删。（`CLAUDE.md` 行为约束）
10. **cron 改动须同步 `docs/cron-catalog.md`**（`prebuild` 钩子 `check-cron-catalog-sync` 会校验，不一致构建失败）。

---

## 11. 定时任务体系（BullMQ + Redis）

- 治理迁移自旧 cron（2026-05-18，方案 C 全量迁移）。骨架 `src/lib/jobs/`（redis/queue/worker/scheduler/catalog/definitions）。
- **8 个 job**：`outbox-worker`(每 5s 心跳) · `release-pending`(每 1min) · `expire-payments`(每 10min) · `daily-metrics` + `report-snapshot`(每日 01:00) · weekly/monthly/yearly 报表通知（精准 cron）。
- **单一真理源** `docs/cron-catalog.md` + `scripts/check-cron-catalog-sync.mjs` 一致性校验（挂 `prebuild`）。
- 管理 UI：`/admin/jobs`（仅 super_admin），列表/触发/暂停/恢复/重试失败。
- 开关：`REDIS_URL` 存在性即开关（无独立 ENABLE_CRON）。失败处理：指数退避→dead-letter(7 天)→**日志告警**（不接入 Sentry）。

---

## 12. 环境与密钥

| 文件 | 用途 |
|---|---|
| `.env.development` / `.env.production` | 非敏感默认值（入库） |
| `.env.development.local` / `.env.production.local` | 敏感明文（**不入库**，gitignore） |
| `.env.*.local.enc` | SOPS 加密版（入库，可追溯） |
| `.env.test.local` | 验证脚本凭证（`.example` 为模板） |
| `.sops.yaml` | SOPS 加密规则 |

- 密钥总览见 `docs/secrets.md`、`docs/password-management.md`。
- 支付凭证（多商户）：`MERCHANT_{ref}_WECHAT_*` / `MERCHANT_{ref}_ALIPAY_*`，管理见 `docs/payment-credential-management.md` + `docs/payment-merchant-credentials-guide.md` + `scripts/merchant-cred.sh`。
- 七牛 AK/SK 目前走 docker env 明文（待加固 docker secrets，见待办 P2-7）。

---

## 13. 部署与运维

- **方式**：本地 → `deploy.sh`（rsync/ssh + docker build 不可变镜像 + `prisma migrate deploy`）。无 GitHub Actions、无 K8s。
- **prod 部署严格走 migrate deploy**（dev 才 migrate dev）。指南 `docs/deploy-guide.md`。
- VPS：`42.193.173.31`，域名 `ems.ben-le.cn`（Caddy 自动 HTTPS）。
- 应急脚本：`redeploy.sh`。
- 管理员密码轮换：`npm run rotate:admin`。
- **从零重置 + 重新部署**（清空 DB/七牛/Meili/Redis + 轮换可自动生成密钥，第二轮试迁移前用）：见 **`docs/fresh-start-reset/`**（`README.md` Runbook + `gen-secrets.sh` 一键密钥轮换 + 可填充模版 + `CHECKLIST.md`）。⚠️ 硬重置销毁数据卷时**只删数据卷、保留 `caddy_*`（LE 证书）**；空卷全新部署须 `ssh-deploy --skip-seed`（lessons #298）。

---

## 14. 测试与验证体系

- **单元/集成**：Vitest（`npm test`）。
- **E2E**：Playwright（`npm run test:e2e`）。配置 `playwright.config.ts`。
- **领域验证脚本**：`scripts/verify-*-dev.mjs` / `verify-*-prod.mjs`（**265 个**）——每个功能落地都配端到端验证脚本，dev + prod 双跑。这是本项目「Evidence > 自述」纪律的载体。
- **schema 漂移**：`npm run db:check-drift`。
- **cron 一致性**：`npm run check:cron-catalog`。
- 凭证：`.env.test.local`（test-creds helper），脚本不硬编码密码。

---

## 15. 进度时间线（里程碑）

| 时间 | 里程碑 |
|---|---|
| ~2026-03/04 | Phase 2 全功能 + RBAC/权限/分页/凭证安全/行级过滤 + 安全加固 |
| 2026-04-18 | **生产首次部署**（VPS） |
| 2026-04-25 | **HTTPS 域名上线**（Caddy + Let's Encrypt） |
| 2026-05-06~08 | 订单状态机 v3（status=5 待对账 / 整单退 / 谈判退）+ 转期 v2.0-2.3 |
| 2026-05-12~13 | 退费闭环（refundType 5/6、按期两步审批、status=40 终态）+ 对账异常三出口 + 优惠 applyTo=all + Payment.status=5 |
| 2026-05-14 | 双课程体系班级 + schema 漂移全量收尾（11 项归零 + 检测机制） |
| 2026-05-15 | 七牛 Kodo 迁移 + 作业图片批注双轨 + 一手机号多家长 |
| 2026-05-16 | 小程序工作台重构 + 校英 SchoolIn |
| 2026-05-17 | 已消耗课时退费/转期拆期补满 + 优惠政策 v2 |
| 2026-05-18 | BullMQ cron 治理迁移 |
| 2026-05-19 | 首页角色驱动改造（6 角色路由 + 真实数据） |
| 2026-05-28 | **M2.6 加盟 RLS 多租户隔离**（阶段 0-7，含非 superuser 根治） |
| 2026-06 | **Phase 8 教务迁移 prod**（班级/排课/考勤 15 校区） |
| 2026-06-11 | 支付多商户化 + 收入轮换 + 清分台账 上线 |
| 2026-06-13~14 | UI 品牌化 v2 + 空态 + 导航 IA + 排版打磨；待迭代审计；移除 Sentry/Umami 规划 |

---

## 16. 当前进度与待办

### ✅ 已完成（核心业务闭环非常完整）
订单全状态机、退费/转期全闭环、RBAC + 加盟 RLS 多租户、多商户在线支付（含支付宝、轮换、清分）、报表、教务（班级/排课/考勤/作业批注）、课时账户、合同签署、数据迁移工具链、首页角色驱动、UI 品牌化、定时任务治理。

### 🔧 待完善 / 待迭代 → 详见 **`docs/pending-iterations-audit.md`**
- 🔴 **P0**：① 数据迁移**正式切换**未执行（增量漂移每天涨）② 小程序前端**未发布**（多功能后端已成）。
- 🟠 **P1**：① 在线退款接业务流（lib 已有微信/支付宝退款 API，零调用点）② 微信通知共存方案落地（待拍板）。
- ⚪ **P2**：mini 财务/已读占位、空态档2 收尾、字体规范、多 org 用户支持、schoolin 性能、七牛密钥加固、死代码清理。
- ❌ **已决定不做**：Sentry、Umami（告警停留日志级；已从铁律移除）。

---

## 17. 文档地图（去哪查什么）

### 根目录
- `CLAUDE.md` — AI 协作工程模式（两阶段、人格、铁律）。
- `INSTRUCTIONS.md` — 项目技术指令 + 架构铁律 + 环境变量表。
- `AGENTS.md` — 代理协作说明。

### `docs/`（面向运维/开发的稳定文档）
| 文档 | 内容 |
|---|---|
| **`PROJECT-OVERVIEW.md`** | 本文，全景导航 |
| `pending-iterations-audit.md` | 待完善/待迭代全域盘点 |
| `order-operations-guide.md` | **订单/支付/退费操作手册（152KB，资金操作必读）** |
| `user-manual.md` | 用户使用手册 |
| `role-permission-matrix.md` | 角色权限矩阵 |
| `deploy-guide.md` | 部署指南（`deploy.sh` 全命令） |
| **`fresh-start-reset/`** | **从零重置 + 重新部署 Runbook**（清空 DB/七牛/Meili/Redis + 轮换密钥，含 `gen-secrets.sh` 密钥生成脚本 + 模版 + 清单；试迁移前用） |
| `dev-setup.md` | 本地开发环境搭建 |
| `cron-catalog.md` | 定时任务单一真理源 |
| `secrets.md` / `password-management.md` | 密钥与密码管理 |
| `payment-credential-management.md` / `payment-merchant-credentials-guide.md` | 多商户支付凭证 |
| `wechat-notify-migration-coexistence.md` | 微信通知迁移共存方案（讨论中） |

### `tasks/`（规划/复盘/教训）
- `lessons.md` — **298 条踩坑教训**（按 #编号；改动前 grep 相关条目能避雷）。
- `todo.md` — 滚动任务日志（368KB）。
- `plan_*.md` — 各专题方案（migration / franchise / m26_rls / reports / discount_policy_v2 / payment_multi_merchant / p8_teaching ...）。
- `research_*.md` / `review_*.md` / `sop_*.md` — 调研 / 复审 / 操作手册。

### 记忆系统（`~/.claude/.../memory/MEMORY.md`）
AI 长期记忆索引：工具偏好、铁律、专题（迁移/加盟归属/微信通知）、当前进度。

---

## 18. 接手第一周行动清单

1. **读**：本文 → `INSTRUCTIONS.md` → `docs/dev-setup.md` → §10 铁律 → `docs/order-operations-guide.md` 前几章。
2. **跑起来**：按 `dev-setup.md` 起 dev 容器（`docker compose -f docker-compose.dev.yml up`），访问 `localhost:20300`。记住「改代码 → `docker restart app-claude`」。
3. **看数据**：`npm run db:studio` 或 psql（dev `20432`）浏览 schema；先看 `Order`/`Payment`/`OrderItemPeriod`/`Class` 几张核心表。
4. **跑一次验证**：挑一个 `scripts/verify-*-dev.mjs` 跑通，理解验证模式。
5. **理解状态机**：§6 + 在 dev 走一遍「下单→支付→对账→退费」体会 `Order.status` 流转。
6. **第一个改动**：从 P2 小项或文案/UI 入手，全程遵守「先提方案 → 改 → `tsc` → `db:check-drift`（若动 schema）→ verify 脚本 → 汇报」。
7. **遇坑先搜** `tasks/lessons.md`——大概率已有人踩过。

---

> 本文是「地图」，不是「全部」。任何与代码冲突之处，**以代码与 `prisma/schema.prisma` 为准**（参见 lessons #297：判定实现状态必须看实际调用链，文档与勾选只是线索）。
