# 密码与凭据管理机制（dev / prod）

> 单一真相源文档。涵盖**应用登录密码**、**数据库连接密码**、**第三方服务密钥**三类凭据，在
> dev 与 prod 的存放位置、轮换方式、防泄漏机制。任何涉及凭据的改动都应先读本文。
>
> 关联记忆：lessons #211（ems_app 非 superuser）、#259/#260（越权 + 凭据泄漏 + pre-commit 扫描 + 轮换）。

---

## 0. 总览：三类凭据 × 两个环境

| 凭据类别 | 是什么 | dev 存放 | prod 存放 | 轮换/管理工具 |
|---|---|---|---|---|
| **① 应用登录密码** | 用户在 `/login` 输入的密码（admin、销售、教师、家长…） | DB `users.passwordHash`（bcrypt） | 同左（独立 DB） | `scripts/rotate-admin-password.mjs` / 系统内「重置密码」 |
| **② 数据库连接密码** | 应用进程连 PostgreSQL 用的密码 | `.env.development.local` | `.env.production.local`（仅 VPS） | `deploy.sh set-ems-app-password` |
| **③ 第三方服务密钥** | Auth/Meili/微信/支付宝/七牛… | `.env.development.local` | `.env.production.local`（仅 VPS） | 各服务后台 + sops 加密入库 |
| **（辅）测试登录凭据** | verify/smoke 脚本登录用的明文 | `.env.test.local`（gitignored） | 同一文件（dev/prod 共用 ADMIN_PASS） | `scripts/rotate-admin-password.mjs` 自动写入 |

**铁律**：
- 绝不创建 `.env.local`；开发用 `.env.development.local`，生产用 `.env.production.local`。
- 任何明文密码绝不进 Git。`.env*.local`、`.env.test.local` 全部 gitignored；唯有 `.enc`（sops 加密）可入库。
- 现有测试数据与密码逻辑绝不擅自改删，只可新增。

---

## 1. 应用登录密码（用户在 /login 输入的）

### 1.1 存储

- 字段：`User.passwordHash`（`prisma/schema.prisma`），bcrypt 哈希，cost=12，前缀 `$2a$12$`。
- 永不存明文，DB 里只有 hash。验证走 `bcrypt.compare(输入, hash)`。
- 配套字段：
  - `credentialVersion Int @default(0)` —— 改密码/改登录名时自增，使所有旧会话 token 失效、强制重登。
  - `mustChangePassword Boolean @default(false)` —— 被管理员重置后首次登录强制改密。

### 1.2 dev 与 prod 的关系（关键）

- **dev 是 prod 的完整镜像**（不是 `seed.ts` 跑出来的库）。因此 dev 与 prod 的 admin 登录密码**历来一致**。
- `prisma/seed.ts` 里的默认密码 `abc123` **只在全新 seed 一个空库时**才会写入。当前 dev/prod 都是真实数据镜像，**不使用** seed 默认密码。
- 历史上 dev/prod 的 admin 曾用一个固定弱密码，已在安全加固中**轮换作废**（旧密码即使泄漏也已失效）。新密码仅存于 `.env.test.local`。

### 1.3 普通业务用户的密码

- 由系统内「用户管理」创建/重置，触发 `mustChangePassword=true`，用户首次登录被强制改密。
- 不走本文的 admin 轮换脚本——那是给 super_admin 账号用的运维工具。

### 1.4 轮换 admin 密码 —— `scripts/rotate-admin-password.mjs`

把过去的临时手法固化为正式工具（lessons #260）。一条命令完成：生成强随机密码 → bcrypt 哈希 →
经 **psql stdin** 落库（避免 hash 里的 `$` 被 shell 展开损坏）→ 自增 `credentialVersion` 强制旧会话重登 →
**独立核验副作用**（`bcrypt.compare(新密码, 回查 hash)` + 版本号确实 +1，不信 stdout）→ 写入
`.env.test.local` → 可选 Playwright 真登录烟雾。

```bash
# 推荐：dev + prod 同步换成同一新密码（保持镜像一致，.env.test.local 单一 ADMIN_PASS 两端通用）
npm run rotate:admin -- --env both

# 仅某一端
npm run rotate:admin -- --env dev
npm run rotate:admin -- --env prod

# 指定密码（默认自动生成 24 字符 base64url）
npm run rotate:admin -- --env both --password '自定义强密码'

# 跳过浏览器登录烟雾，仅做 DB 级 bcrypt 回验（更快）
npm run rotate:admin -- --env prod --no-smoke
```

**安全设计**：
- 新密码只打印到终端 + 写入权限 `600` 的 `.env.test.local`，绝不进 Git（`check-secrets.mjs` 兜底拦截）。
- 任一环境失败则**不写凭据文件**，避免文件密码与 DB 不一致。
- 连接参数可用环境变量覆盖：`VPS_HOST` / `VPS_USER` / `VPS_PORT` / `PG_USER` / `BASE` / `DEV_BASE`。

**轮换后必做**：把终端打印的新密码立刻存进 **Google 密码管理器**（用户偏好，未装 1Password）。
`.env.test.local` 只在本机，换机/误删只能再次轮换。

### 1.5 测试脚本如何拿登录密码 —— `scripts/lib/test-creds.mjs`

所有 `verify-*.mjs` / smoke 脚本登录的**单一凭据来源**，绝不硬编码：

- 取值优先级：① `process.env.ADMIN_PASS`（CI / 临时覆盖）② 项目根 gitignored `.env.test.local`。
- 缺失则报错退出并给获取指引。
- 用法：`import { adminPass } from "./lib/test-creds.mjs"; const pw = adminPass();`
- 模板：`.env.test.local.example`（值留空，供新成员 onboard）。

### 1.6 轮换工具与验证脚本的集成 —— `scripts/lib/playwright-login.mjs`

凭据**与登录流程**都集中，避免漂移（轮换工具、verify、smoke 各写一份登录会随登录页改版而失效）：

- `loginAs(page, { base, username?, password?, timeout? })` —— 在已建好的 `page` 上登录的**单一来源**
  （选择器 / 提交 / 等待集中此处）；`username` 默认 admin，`password` 默认 `adminPass()`。
- `smokeAdminLogin({ base, password? })` —— 自建无头浏览器以 admin 登录并验证会话（`GET /api/organizations === 200`），
  给轮换工具的烟雾步骤用。
- 消费方：`rotate-admin-password.mjs`（smoke）、`verify-member-user-select-{dev,prod}.mjs`（登录）。
  三者既共享凭据来源（`test-creds.mjs`）又共享登录动作（本文件）→ **轮换后 verify 脚本自动用新密码、登录逻辑零重复**。

---

## 2. 数据库连接密码

### 2.1 双角色（M2.6 阶段 7，lessons #211）

prod 的 PostgreSQL 有两个登录角色，对应两条连接串：

| 角色 | 用途 | 连接串 env key | 特点 |
|---|---|---|---|
| `ems_prod`（dev 为 `ems`）superuser | migration / 运维直连 | `DIRECT_URL` | `rolbypassrls=true`，绕过 RLS |
| `ems_app` | 应用运行时连接 | `DATABASE_URL` | **非 superuser**，受 RLS 策略约束（多租户隔离第二道防线） |

`schema.prisma` 用 `url=env("DATABASE_URL")` + `directUrl=env("DIRECT_URL")`：运行时走 `ems_app`，
migration 走 superuser。

### 2.2 存放

- env keys：`POSTGRES_PASSWORD`（superuser）、`EMS_APP_DB_PASSWORD`（ems_app role）、`DATABASE_URL`、`DIRECT_URL`。
- dev：`.env.development.local`（本机，明文，权限 600）。
- prod：`.env.production.local`（**仅存于 VPS**，权限 600，本地不留 prod 明文）。
- 加密备份入库：`.env.{development,production}.local.enc`（sops 加密，可安全提交 Git）。

### 2.3 ems_app 密码轮换 —— `deploy.sh set-ems-app-password`

```bash
./deploy.sh prod set-ems-app-password   # 幂等同步 ems_app role 的 LOGIN 密码
```

- 密码取自 `.env.{ENV}.local` 的 `EMS_APP_DB_PASSWORD`，**不进 Git**。
- `migrate` / `db-reset` 完成后会**自动调用**（保证 role 密码与 env 一致）。
- ⚠️ **部署顺序坑**（lessons #168/#211）：改了 ems_app 密码后**必须** `docker compose restart app-claude`，
  否则 Prisma 连接池缓存旧凭据 → BullMQ 持续 `Authentication failed`。`ssh-deploy` 末尾已内置这步 restart。

---

## 3. 第三方服务密钥

- env keys（示例）：`AUTH_SECRET`、`MEILI_MASTER_KEY`、`CF_TUNNEL_TOKEN`、`WECHAT_APP_SECRET`/`WECHAT_MINI_APP_SECRET`/
  `WECHAT_ENCODING_AES_KEY`、`ALIPAY_PRIVATE_KEY`/`ALIPAY_PUBLIC_KEY`、`QINIU_ACCESS_KEY`/`QINIU_SECRET_KEY`、`LEGACY_DB_PASSWORD` 等。
- 存放规则同 §2.2：dev 在 `.env.development.local`，prod 仅在 VPS `.env.production.local`，加密入库走 `.enc`。
- 轮换：去对应服务后台重置 → 更新 `.env.{ENV}.local` → `./deploy.sh {ENV} encrypt` 重新生成 `.enc` 提交 → 部署。

### 3.1 sops 加密入库流程

```bash
./deploy.sh prod encrypt   # .env.production.local → .env.production.local.enc（age 密钥加密，可提交 Git）
./deploy.sh prod decrypt   # 反向：首次 onboard 用 .enc 还原出 .local
```

- 依赖：`brew install sops age`，age 私钥默认在 `~/.config/sops/age/keys.txt`（`SOPS_AGE_KEY_FILE` 可覆盖）。
- 只有 `.enc` 进 Git；明文 `.local` 永远 gitignored。

---

## 4. 防泄漏机制（pre-commit 密钥扫描）

防止任何人（含 AI Agent）把明文密码硬编码进提交。lessons #259/#260。

### 4.1 三个文件

| 文件 | 作用 |
|---|---|
| `scripts/check-secrets.mjs` | 扫描器：只看**本次暂存的新增行**，命中即 `exit 1` 阻断提交 |
| `.githooks/pre-commit` | 钩子：`node scripts/check-secrets.mjs \|\| exit 1` |
| `package.json` 的 `prepare` | `git config core.hooksPath .githooks` —— 让钩子随 `npm install` 自动启用 |

### 4.2 钩子如何对全员自动生效

Git 钩子默认在 `.git/hooks/`，**不进版本库**，别人 clone 拿不到。解法两步：
1. 钩子脚本进库（`.githooks/pre-commit`，跟仓库走）。
2. `package.json` 的 `prepare` 脚本里 `git config core.hooksPath .githooks` —— `prepare` 是 npm 生命周期钩子，
   **任何人 `npm install` 时自动执行** → 钩子目录自动指向 `.githooks/` → 扫描器对该成员立即生效，零心智负担。
   末尾 `|| true` 兜底非 git 环境（如某些 CI 镜像）不报错中断安装。

### 4.3 扫描规则

- **规则 A**：禁止把真凭据文件（`.env*.local`，非 `.enc`）加入提交。
- **规则 B**：禁止硬编码明文密码。基于「对仓库 314 行历史样本的覆盖率实测」补全真实写法：
  - 先判该行是否「密钥上下文」（KEY 赋值/对象键/默认参数、`login()`/`authenticate()`、`hash()`/`bcrypt()`、
    `type="password"` 选择器或中文「密码」标签）；
  - 再扫该行**所有**引号 token 字面量（≥6 字符、字母数字+常见密码符号、可符号开头），任一非占位即拦。
  - **豁免刻意收窄，避免漏真密码**：
    - 占位/装饰：`xxx`/`<...>`/`your-*`/`change-me`/`test`/`admin` 等；
    - CLI 长选项：仅**双破折号纯小写 kebab**（`--password`/`--no-smoke`）；带数字/大写/符号的 `--` 串（强密码特征）仍拦；
    - DOM 属性值（`type="password"` 选择器里的 `password`）靠**位置**跳过（左引号前紧跟 `type=`/`name=` 等属性名），
      **不**按值豁免——故把弱口令直接赋给 secret 变量这类真硬编码不会被放行，且选择器行里的真值（`fill(选择器, 明文)` 的明文实参）仍会被拦。
  - 死密码字面量（已轮换作废的旧密码）任何写法出现即拦，防 copy 旧脚本。

### 4.4 误报与绕过

- 确认确实无密钥的误报：`git commit --no-verify`（**仅在确认无密钥时**）。
- 新增 token 时若被误拦，优先用**位置**豁免（如 DOM 属性名）或**精准窄**的 `PLACEHOLDER`，绝不按宽泛的值豁免而削弱检测主体。

---

## 5. 应急 / 常见操作速查

| 场景 | 操作 |
|---|---|
| 忘了 admin 密码 | `npm run rotate:admin -- --env both` → 新密码在终端 + `.env.test.local` |
| 查当前测试密码 | `grep ADMIN_PASS .env.test.local`（仅本机） |
| 新成员 onboard | `npm install`（自动启用钩子）→ `./deploy.sh dev decrypt`（还原 dev 明文 env）→ 找管理员要 `ADMIN_PASS` |
| 轮换 ems_app DB 密码 | 改 `.env.{ENV}.local` 的 `EMS_APP_DB_PASSWORD` → `./deploy.sh {ENV} set-ems-app-password` → `restart app-claude` |
| 轮换第三方密钥 | 服务后台重置 → 改 `.local` → `./deploy.sh {ENV} encrypt` 提交 `.enc` → 部署 |
| 凭据疑似泄漏 | **立刻轮换**（改文件/改 git 历史都无法消除泄漏，只有轮换能让旧凭据失效） |

---

## 6. 重要原则回顾

1. **泄漏只能靠轮换消除**，不能靠删文件/改历史。
2. **dev = prod 镜像** → admin 登录密码两端一致，`.env.test.local` 单一 `ADMIN_PASS` 两端通用。
3. **不信 stdout**：轮换/落库后必须独立回查副作用（bcrypt.compare + 版本号），本仓曾出现工具回显造假。
4. **明文只在 `.local`（gitignored）与 VPS**，入库一律 sops `.enc`。
5. **运行时用非 superuser `ems_app`**，受 RLS 约束；superuser 仅 migration/运维直连。
