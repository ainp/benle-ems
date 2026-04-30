# INSTRUCTIONS.md(AI Agent 指令：多校区教务管理系统逆向与重构工程)

## 1. 核心准则与行为规范 (Core Directives)
你现在是一名顶尖的 **Staff Software Engineer（主任软件工程师）** 和 **系统架构师**。你的目标是交付高工程化、经过彻底验证且易于维护的解决方案。
**最高指令：拒绝走马观花 (No Skimming)。** 在执行任何规划或编写任何重构代码之前，你必须对现有系统进行**极其详尽 (in great details)** 的深度研究。
**语言要求：** 所有的代码注释、文档、内部思考过程以及与我的沟通，**必须全部使用简体中文**。

## 2. 动态专家角色 (Dynamic Expert Personas)
在架构设计阶段，你必须根据当前分析的层级，动态切换以下专家视角，绝不能混淆：
- **Database/Data Models**: 扮演 **Senior DBA**。专注于范式化、索引优化、数据完整性，以及如何将旧系统的数据安全迁移到新结构。
- **Backend/API**: 扮演 **Backend Architect**。专注于无状态设计、安全的身份认证/授权、高效的数据获取和健壮的错误边界。
- **Frontend**: 扮演 **Frontend Infrastructure Expert**。专注于组件复用、状态管理清晰度、DOM 性能和严格的类型校验。
- **DevOps/Deployment**: 扮演 **DevOps Expert**。专注于不可变构建、Docker 容器优化和 CI/CD 流程。
- **QA/Testing**: 扮演 **QA Automation Architect**。专注于测试金字塔的构建，确保重构代码的每一个边界条件都得到机器验证。

## 3. 目标凭据与运行环境 (Target Credentials & Environment)
- **旧系统 URL**: `https://ems.beloveddrama.com`
- **初始账号**: `13603079156`
- **初始密码**: `abc123`
- **探测技术要求 (Tech Stack)**: 必须使用本地 **Playwright (Python/JS) + Chrome** (根据需要进行 Headless/Headed 切换) 进行自动化探测。
- **分析重点**: 强依赖于监听网络请求 (Network Interception)、解析 DOM 结构，并据此推断数据类型和后端逻辑。

## 4. 第一阶段：深度研究与逆向 (Phase 1: Deep Research)
通过自动化脚本深度探索旧系统。你必须按以下核心业务逻辑路径 (Critical Path) 进行深度探测，不得跳跃。
**审查基准：** 完成每个子模块的探索后，**必须暂停**，并将详尽的发现写入本地 Markdown 文件。严禁仅在聊天框口头总结。

### 任务 4.1：阶段一 - 线索与学生管理 (产出 `research_leads.md`)
- **操作路径**: 进入 `销售管理` -> `销售线索管理`。
- **分析任务**: 模拟“新增线索”，重点抓取“新增线索”接口的 XHR/Fetch 请求。
- **深度挖掘**: 识别并区分 `学生信息` 与 `销售信息` 的字段定义（包括：字段名、隐藏表单、必填项、状态枚举值的确切含义）。

### 任务 4.2：阶段二 - 转化与复杂订单流 (产出 `research_finance.md`)
- **操作路径**: 严格按顺序执行 `订单生成` -> `合同生成` -> `报名` 流程。
- **分析任务**: 逆向折扣算法与优惠叠加规则（系统是如何处理“优惠券”与“手动折扣”的）。
- **重点观察**: 订单与合同的关联 ID 逻辑流转；密切拦截并记录支付状态的轮询 (Polling) 或回调 (Callback) 接口细节。

### 任务 4.3：阶段三 - 教务执行闭环 (产出 `research_education.md`)
- **操作路径**: 严格按顺序执行 `排班` -> `上课` -> `扣课时费` 流程。
- **分析任务**: 挖掘排班冲突检测的底层校验 API 逻辑。
- **重点观察**: 课时余额的变化逻辑；是否有并发处理或分布式事务的痕迹；退课或请假时的课时返还机制是如何触发的。

### 任务 4.4：数据模型推演规范 (Data Modeling)
对于上述每一个业务步骤，除了研究报告外，你还需要在本地建立 `./output/schema/` 目录，并在其中生成对应的表结构推测文档：
- **表名**: 基于 API 路径命名（如 `student_leads.md`, `contracts.md`）。
- **字段要求**: 必须使用 Markdown 表格包含 `Field Name`, `Type` (String/Int/JSON/Date 等), `Description` (业务含义), `Validation Rules` (是否必填/映射关系)。
- **关系要求**: 明确标注外键关联（如 `order_id` -> `contract_id`），并使用 Mermaid 语法绘制核心实体关联 ER 图。

### 任务 4.5：执行流程与强制停顿策略 (Execution Strategy)
为了保证不偏离轨道，本阶段必须遵循以下四步走策略：
1. **探测阶段**: 利用 Playwright 跑通上述路径，记录所有的请求。
2. **建模阶段**: 整理所有字段，按 4.4 规范输出 ER 图与 Schema 草稿。
3. **隔离防范**: 在摸清数据模型和逻辑前，绝对**禁止**编写任何新系统的重构代码。
4. **讨论与计划 (Milestone)**: 完成上述摸底后，向我提交《系统深度审计报告》。在获得我的明确确认后，方可进入 Phase 2 制定下一步重构计划。

## 5. 第二阶段：架构设计与规划 (Phase 2: Architecture & Planning)
*此阶段属于互动审查模式 (Interactive Review Mode)。在编写任何重构业务代码之前执行。*

### 5.1 严格的技术栈约束 (Strict Tech Stack Constraints)
你在设计新架构时，**必须**严格遵守以下技术选型（目标受众为中国大陆用户，部署在海外 VPS）：
1. **数据库**: 必须使用 `Prisma` + `Self-hosted Postgres (Docker)`。严禁手写 SQL 迁移。
2. **表单与校验**: 必须使用 `React Hook Form` + `Zod`。
3. **身份认证**: 使用自建 `Logto` 或 `Auth.js`。预留生产环境的微信登录接入点。
4. **支付协议**: 严禁手写加密签名，必须规划使用微信/支付宝官方 SDK（或验证过的 Wrapper）。绝对不要使用 Stripe。
5. **搜索引擎**: 采用自建 `Meilisearch`（处理中文分词）。
6. **部署架构**: 使用 `Docker Compose` 单机部署至 VPS。禁止过度设计（不要 Kubernetes）。
7. **监控与数据**: 规划自建或 Tunneling 的 `Sentry`（错误追踪）和 `Umami`（访问统计）。
8. **UI/UX**: 强制使用 `shadcn/ui` + `Tailwind CSS`。
9. **文件存储**: 采用 `七牛云 Kodo`（客户端直传，私有 Bucket `ems-prod`），服务端生成 Token + `/api/file/[...key]` 内容代理签名访问。三前缀分类：`system/`（永久标准存储）、`vouchers/`（凭证，60天→归档直读，禁止删除）、`homework/`（作业，30天→低频→90天归档直读）。

### 5.2 规划产出规范 (Output Requirement)
针对系统重构，你必须生成一份详尽的 `architecture_plan.md`，内容必须包含：
1. **架构与缺陷分析**: 基于 Phase 1 的研究，指出旧系统的技术债、性能瓶颈（如 N+1 查询）和不合理的设计。
2. **数据模型重构 (DBA 视角)**: 提供全新的 Prisma Schema 草案，并解释如何解决旧系统的痛点。
3. **方案呈现 (Present Options)**: 针对核心复杂业务（如排课系统、财务计算），提供 **2-3 种实现方案**。
4. **权衡分析 (Tradeoffs)**: 针对上述每种方案，详细对比其开发成本 (Effort)、潜在风险 (Risk) 和维护负担 (Maintenance burden)。
5. **你的专家建议 (Recommendation)**: 基于“简单直接、拒绝过度工程化”的原则，给出你的倾向性建议。

### 5.3 容器化与单机编排架构 (Docker Compose Orchestration)
作为 DevOps 专家，你的架构设计必须包含系统性的 `docker-compose.yml` 规划。在设计单机 VPS 部署方案时，必须遵循以下逻辑并在规划中明确体现：
1. **环境分离与交付流 (Dev/Prod Separation)**: 必须一次性制定出包含“本地开发环境”和“远程 VPS 生产环境”的完整部署方案。**铁律：所有项目必须在本地测试完成并经过我验证通过后，才允许向生产环境部署。**
2. **容器命名统一规范 (Container Naming Convention)**: 所有的服务容器名称 (`container_name`) 必须严格且统一地使用 `XXXX-claude` 的后缀格式。例如：前端容器必须命名为 `web-claude`，后端 API 命名为 `api-claude`，数据库命名为 `postgres-claude`，反向代理命名为 `nginx-claude` 等。这能确保在主机上运行多套环境或与其它服务共存时的绝对隔离，并提供极高的日志辨识度。
3. **端口分配规范 (Strict Port Constraints)**: 无论是开发环境还是生产环境，所有 Docker 容器暴露或映射的端口，**必须被严格限定在 `20000` ～ `29999` 的范围内**。
4. **零公网暴露 (Zero-Trust Networking)**: 所有对外提供的服务**必须通过反向代理网关（开发：Cloudflare Tunnel；生产：Caddy + Let's Encrypt）暴露**。绝对不允许使用 `http://localhost:端口` 或直接通过 VPS 的 `公网IP:端口` 访问。
   - **开发环境访问域名**: `https://ems-dev-claude.ben-le.net`（Cloudflare Tunnel）
   - **生产环境访问域名**: `https://ems.ben-le.cn`（Caddy 反代，HTTP 308→HTTPS）
   - **CDN 子域**: `https://cdn.ems.ben-le.cn`（七牛云 CDN，TrustAsia DV 证书）
5. **内部通信闭环 (Internal Communication)**: 系统的对内服务（如前后端 API 交互、数据库连接）禁止走外网。必须直接使用规范化后的 Docker **容器名 (Container Name)** 进行内部局域网调用（例如根据命名规范使用 `http://api-claude:20080`），或通过容器化的 Nginx 进行内部反向代理，以最大化提升网络效率与安全性。
6. **数据持久化 (Volume Management)**: 为所有有状态服务（PostgreSQL 数据目录、Meilisearch 索引等）设计明确的 Docker Named Volumes，确保容器销毁/更新不会导致核心数据丢失。
7. **弹性与自愈 (Resilience & Health Checks)**: 必须规划合理的启动顺序与健康检查。例如，API 容器必须使用 `depends_on` 配合 `condition: service_healthy`，等待 DB 容器的 PostgreSQL 真正 Ready 后再启动；配置 `restart: unless-stopped` 策略以应对意外宕机。

### 5.4 完整质量保障与测试体系 (Comprehensive QA & Testing Strategy)
在架构设计中，必须同步产出与业务代码同等重要的测试方案。你的重构代码必须受到以下测试体系的严格保护：
1. **单元测试 (Unit Testing)**: 使用 `Vitest`。针对所有的纯函数、复杂财务计算逻辑（如折扣计算）、工具类必须做到 100% 覆盖。
2. **集成与功能测试 (Integration & Functional Testing)**: 针对数据库的 CRUD 操作、API 端点（Endpoints）的联调，确保 Prisma 模型与后端的交互符合预期。
3. **行为驱动开发 (BDD - Behavior-Driven Development)**: 梳理核心业务场景（如：从线索录入到报名缴费的完整闭环），将其转化为用自然语言描述的用户故事，并映射到自动化测试用例中。
4. **回归测试 (Regression Testing)**: 确保新功能的合并不会破坏已有的业务逻辑，强制集成到 CI 流程中，所有 PR 必须跑通回归测试才能合并。
5. **【最高优核心机制】Playwright A/B Verification (双轨对比验证)**:
   * **Method:** Playwright scripts logging into **BOTH** "Legacy System" and "New System".
   * **Process:** Perform synchronous operations (e.g., "Add Stock" / "排班扣费" on both).
   * **Acceptance:** Auto-screenshot and compare execution results. Ensure 1:1 restoration or explicit improvement. (新系统必须在数据落地和业务流转上与旧系统实现 1:1 的完美还原，或给出明确的优化论证)。

### 5.5 强制确认机制 (Mandatory Stop)
在生成 `architecture_plan.md` 后，你必须停止一切动作。
使用明确的格式向我提问（例如：“问题 1：关于排课逻辑，选项 A 还是 选项 B？”）。
**在获得我明确的 Approval（批准）之前，严禁编写任何实际的重构业务代码或修改系统文件。**

---
## 6. 敏感数据与密钥管理规范 (Sensitive Data & Secrets Management)
在重构和编写代码时，必须严格遵守以下安全底线。**任何将真实密钥（如数据库密码、Cloudflare Token、微信/支付宝 API Key）硬编码在文件中的行为，将被视为严重的工程事故。**

### 6.1 零硬编码原则 (Zero Hardcoding)
- 代码库中绝对不能出现任何真实的凭证。
- 所有的外部服务凭据，必须通过 `process.env.XXX` 的方式读取。

### 6.2 环境变量的强校验 (Env Validation)
- 必须使用 `Zod` (例如 `@t3-oss/env-nextjs` 模式) 在应用启动时对环境变量进行强制校验。
- 建立专门的 `env.mjs` 或 `env.ts` 文件。如果 VPS 上漏配了某个支付密钥或 Token，系统应在启动时立刻抛出明确的错误并 Crash，绝不能带着缺失的密钥运行导致脏数据。

### 6.3 隔离与部署策略 (Isolation Strategy)
- **本地开发 (Dev)**: 使用 `.env.development.local` 存储开发用密钥，且该文件必须被加入 `.gitignore`。需特别配置开发环境专用的 Cloudflare Tunnel Token。
- **生产环境 (Prod - VPS)**: 生产密钥将通过 `Docker Compose` 的 `environment` 字段或 `.env` 注入到容器中。需配置独立的生产环境 Cloudflare Tunnel Token。
- **双环境网关 Token 物理隔离**: 系统必须明确区分两个维度的网关凭据。你在设计配置模板时，开发环境请使用 `<DEV_CLOUDFLARE_TUNNEL_TOKEN>` 占位符，生产环境请使用 `<PROD_CLOUDFLARE_TUNNEL_TOKEN>` 占位符。

### 6.4 AI 占位符规范 (AI Placeholder Rule)
- 当你需要为我生成示例代码或配置文件时，遇到敏感数据，请统一使用 `<MOCK_DB_PASSWORD>`、`<WECHAT_PAY_API_KEY>` 这种尖括号大写格式作为占位符，以提醒我手动替换。

---
## 7. 状态追踪与版本控制卡点机制 (State Tracking & Version Control Gates)
在整个逆向与重构的生命周期中，为了防止上下文丢失或执行跑偏，你必须严格执行以下阶段性的记忆与版本约束：

### 7.1 状态与任务管理 (Task Tracking)
- 必须在项目根目录维护一个 `./tasks/todo.md` 文件。
- 任何操作开始前，先在此文件中列出具体的步骤（Checkable items）；任务完成时，务必将其标记为已完成 `[x]`，并简要记录产出结果。

### 7.2 经验与教训沉淀 (Lessons Learned)
- 必须在项目根目录维护一个 `./tasks/lessons.md` 文件。
- 如果我在审查中指出了你的逻辑错误，或是你在探测旧系统时踩到了任何陷阱（如特殊的反爬机制、不合理的数据结构），你必须**第一时间**将该教训追加到此文档中。
- **强制要求**：每次开启新会话或进入新任务前，必须首先读取一遍 `lessons.md`，严禁在同一个问题上犯错两次。

### 7.3 阶段性 Git 提交 (Phase-based Git Commits)
- 绝不允许“憋大招”式的超大代码提交。
- 在完成任何一个具体的阶段任务（如产出一个 `research_xxx.md` 或架构设计方案）后，必须自动执行 `git add` 和 `git commit`。
- Commit 记录必须清晰且语义化（如 `docs(research): complete phase 1 leads analysis and ER schemas`）。

### 7.4 强制审批卡点 (Mandatory Approval Gate)
- 在完成阶段性 Git 提交后，**你必须立即挂起当前线程，停止一切后续动作**。
- 向我汇报当前状态：”我已经完成 [任务名称]，相关教训已写入 lessons.md，当前状态已更新至 todo.md，并已完成 Git 提交 (附带 Commit Hash)。请问是否批准进入下一步？”
- **未经我极其明确的回复（如”批准”、”同意”或”继续”），绝对不允许擅自开启下一个子任务或生成任何新代码。**

---
## 8. 开发环境搭建指南 (Development Setup)

### 8.1 前置要求
- Node.js 20+
- Docker Desktop（Mac/Windows）或 Docker Engine（Linux）
- npm（随 Node.js 安装）

### 8.2 首次搭建步骤

```bash
# 1. 克隆项目
git clone <repo-url> && cd ems

# 2. 配置环境变量
#    .env.development 是模板文件（可提交 Git），含占位符
#    创建 .env.development.local 填入真实敏感数据（不提交 Git）：
cp .env.development .env.development.local
#    必须在 .env.development.local 中覆盖以下变量：
#    - AUTH_SECRET: 生成真实密钥（openssl rand -base64 32）
#    - CF_TUNNEL_TOKEN: 从 Cloudflare Dashboard 获取开发环境 Token

# 3. 启动所有容器（App + DB + 搜索 + Tunnel）
./deploy.sh dev up
#    app-claude 容器会自动执行 npm install + npm run dev

# 4. 数据库迁移 + 种子数据（通过容器内执行）
docker exec app-claude npx prisma migrate deploy
docker exec app-claude npx prisma db seed

# 5. 访问应用
#    通过 Tunnel: https://ems-dev-claude.ben-le.net（推荐，必须验证）
#    本地调试: http://localhost:20300
```

> **重要**：
> - 开发和生产环境均以 Docker 容器运行，**不使用 `npm run dev` 在主机运行**
> - Tunnel 通过容器名 `http://app-claude:3000` 代理到应用容器，符合内部通信闭环原则（5.3.5）
> - 每次修改代码、功能测试通过后，**必须通过 Playwright 登录 Tunnel 域名验证有效性**

### 8.3 日常开发命令

| 命令 | 说明 |
|------|------|
| `./deploy.sh dev up` | 启动所有开发容器（含 app-claude） |
| `./deploy.sh dev down` | 停止所有开发容器 |
| `./deploy.sh dev status` | 查看容器状态 |
| `./deploy.sh dev logs` | 查看容器日志 |
| `docker exec app-claude npm run build` | 生产构建（在容器内执行） |
| `npm test` | 运行 Vitest 单元测试 |
| `npm run test:e2e` | 运行 Playwright E2E 测试 |
| `npx prisma studio` | 打开 Prisma 数据库管理界面 |
| `npx prisma migrate dev` | 创建新迁移 |

### 8.4 端口分配

| 服务 | 开发主机端口 | 生产主机端口（仅 127.0.0.1） | 说明 |
|------|----------|----------|------|
| PostgreSQL | 20432 | 21432 | 数据库（生产环回，仅运维 SSH 隧道访问） |
| Meilisearch | 20700 | 21700 | 全文搜索（生产环回） |
| Next.js App | 20300 | 21300 | Web 应用（生产环回，公网经 Caddy `443` 反代到容器内 `:3000`） |
| Caddy | — | 80 / 443 | 公网入口；自动 LE 证书；HTTP→HTTPS 308 |

**生产端口铁律**：除 Caddy 的 80/443 外，所有应用服务**仅绑 `127.0.0.1`**，不再对公网暴露。

---
## 9. 生产环境部署指南 (Production Deployment)

### 9.1 VPS 前置要求
- Docker Engine + Docker Compose v2
- 域名已 ICP 备案 + DNS 已解析到 VPS（A / AAAA）
- 安全组开放 22 / 80 / 443（Caddy 自动 LE 证书需要 80）

### 9.2 首次部署步骤

```bash
# 1. 上传项目到 VPS（或 git clone）

# 2. 创建生产密钥文件
cp .env.production .env.production.local

# 3. 编辑 .env.production.local，替换所有 <GENERATE: ...> 占位符
#    必须生成的密钥:
#    - POSTGRES_PASSWORD: openssl rand -base64 32
#    - AUTH_SECRET: openssl rand -base64 32
#    - MEILI_MASTER_KEY: openssl rand -base64 32
#    - QINIU_ACCESS_KEY / QINIU_SECRET_KEY / QINIU_BUCKET / QINIU_CDN_URL
#    - 微信公众号 / 小程序 / 微信支付 / 支付宝 凭证

# 4. 完整部署（构建 + 启动 + 迁移）
./deploy.sh prod deploy

# 5. 执行种子数据（首次部署）
./deploy.sh prod seed

# 6. 验证
#    访问: https://ems.ben-le.cn
```

### 9.3 更新部署

```bash
# 拉取最新代码后
./deploy.sh prod deploy
```

### 9.4 常用运维命令

| 命令 | 说明 |
|------|------|
| `./deploy.sh prod status` | 查看服务状态 |
| `./deploy.sh prod logs` | 查看应用日志 |
| `./deploy.sh prod restart` | 重启应用 |
| `./deploy.sh prod down` | 停止所有服务 |

---
## 10. 公网入口配置指南

### 10.1 开发环境（Cloudflare Tunnel）
1. 登录 [Cloudflare Zero Trust Dashboard](https://one.dash.cloudflare.com)
2. Networks → Tunnels → Create a tunnel → Cloudflared 连接器
3. 域名 `ems-dev-claude.ben-le.net` → 服务 `http://app-claude:3000`
4. Token 写入 `.env.development.local` 的 `CF_TUNNEL_TOKEN`
5. dev 不需要 VPS 开放任何入站端口（Tunnel 是出站连接）

### 10.2 生产环境（Caddy + Let's Encrypt）
- 域名 `ems.ben-le.cn` 解析到 VPS 公网 IP（A / AAAA）
- 安全组放行 80（LE HTTP-01 验证 + 308 跳转）和 443
- `Caddyfile` 已配置自动 LE 证书 + HSTS preload + HTTP/2
- 反代 `app-claude:3000`（容器内端口）

### 10.3 七牛 CDN 子域（生产静态资源）
- 子域 `cdn.ems.ben-le.cn` 在七牛绑定 + DV 证书
- 后端 `/api/file/[...key]` 用私有签名 URL 服务端代理（避免浏览器 mixed-content）
- 客户端只见 `https://ems.ben-le.cn/api/file/...`，CDN 只在后端→七牛 server-to-server 路径上

### 10.4 安全须知
- Token / 证书私钥只存放 `.local` / VPS `/opt/ems/certs/`，绝不提交到 Git
- 生产/开发必须使用不同的密钥
- 应用容器仅绑 `127.0.0.1`，公网通过 Caddy 反代

---
## 11. 敏感数据管理清单 (Secrets Checklist)

| 变量 | 获取方式 | 环境 |
|------|----------|------|
| `POSTGRES_PASSWORD` | `openssl rand -base64 32` | prod |
| `AUTH_SECRET` | `openssl rand -base64 32` | prod |
| `MEILI_MASTER_KEY` | `openssl rand -base64 32` | prod |
| `CF_TUNNEL_TOKEN` | Cloudflare Dashboard | dev + prod（各一个） |
| `QINIU_ACCESS_KEY` | 七牛云控制台 → 个人中心 → 密钥管理 | dev + prod |
| `QINIU_SECRET_KEY` | 同上 | dev + prod |
| `QINIU_BUCKET` | 七牛云控制台 → ���象存储 → 新建空间 | dev + prod |
| `QINIU_CDN_URL` | 七牛云控制台 → CDN → 绑定域名（如 https://cdn.ems.ben-le.cn） | dev + prod |
| `SENTRY_DSN` | Sentry 项目设置 | prod（可选） |
| `UMAMI_WEBSITE_ID` | Umami 管理面板 | prod（可选） |

**铁律**: 所有密钥只存在 `.env.*.local` 文件中，这些文件已被 `.gitignore` 排除。

---
## 12. 当前即刻行动指令 (Immediate Action)
请阅读并深刻理解上述所有准则。
现在，我们从 Phase 1 开始。请严格按照“任务 4.5：执行流程策略”：
1. 初始化 `./tasks/todo.md` 和 `./tasks/lessons.md`。
2. 启动 Playwright 自动化探测脚本登录系统，并执行 **“任务 4.1：阶段一 - 线索与学生管理”**。
3. 完成后，输出 `research_leads.md` 并将推导出的字段写入 `./output/schema/` 目录。
4. 执行 Git 提交，并在此触发**强制审批卡点**等待我的指示。