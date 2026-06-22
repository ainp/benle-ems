# EMS 部署手册

> 唯一真理源是 `deploy.sh`（817 行，15 个子命令）。本手册按其真实行为编写，改 `deploy.sh` 后请同步本文件。

## 1. 环境信息

| 项目 | 值 |
|------|------|
| VPS | 腾讯云 `42.193.173.31`（Debian 12），SSH `ssh deploy@ems.ben-le.cn` |
| 主域 | `https://ems.ben-le.cn`（Caddy + Let's Encrypt 自动签发，HTTP 308→HTTPS） |
| dev 公网 | `https://ems-dev-claude.ben-le.net`（Cloudflare Tunnel） |
| CDN 域 | `https://cdn.ems.ben-le.cn`（七牛 Kodo + TrustAsia DV） |
| VPS 部署目录 | `/opt/ems/`（仅放 `docker-compose.prod.yml` + `.env.production` + `.env.production.local` + 镜像 tar + `backups/`） |

### dev / prod 文件对照（`deploy.sh` 按首个参数切换）

| | dev | prod |
|---|---|---|
| compose | `docker-compose.dev.yml` | `docker-compose.prod.yml` |
| env 模板（进 Git） | `.env.development` | `.env.production` |
| env 真值（**不进 Git**） | `.env.development.local` | `.env.production.local` |
| 运行位置 | 本地 Docker（`localhost:20300`） | VPS（`127.0.0.1:21300` ← Caddy 反代） |
| app 容器 | 容器内构建（NODE_ENV=production；改代码后 `docker restart app-claude` 触发重建，lessons #141） | `ems-app:latest` standalone 产物（`ssh-deploy` 本地 build 后打包） |

> ⚠️ **铁律**：绝不创建 `.env.local`；dev 用 `.env.development.local`，prod 用 `.env.production.local`。

---

## 2. 必读架构概念

部署前理解这几点，能避开 90% 的坑。

### 2.1 双数据库连接（M2.6 RLS，lessons #209）
应用运行时分两个 Postgres 连接身份：
- **`DATABASE_URL` → `ems_app`**（非 superuser）：业务运行时连接，受 RLS policy 约束（加盟多租户隔离真正生效点）。
- **`DIRECT_URL` → `ems_prod`**（superuser）：DDL / migration / shadow DB drift 检测用。

`ems_app` 的登录密码 **不进 Git、不进 migration 文件**，由 `EMS_APP_DB_PASSWORD` 环境变量驱动 `ALTER ROLE ems_app PASSWORD`，通过 `set-ems-app-password` 子命令幂等同步。`migrate` / `ssh-deploy` / `db-reset` 都会在改动 DB 后自动调用它，并 `restart app-claude` 让 prisma 用新密码重连（避免旧 credentials 缓存）。

### 2.2 env 文件分层 + sops 加密
- `.env.{development,production}`：模板，**只放占位/非敏感**，进 Git。
- `.env.{development,production}.local`：真实密钥，**chmod 600，不进 Git**。
- `.env.{...}.local.enc`：sops + age 加密产物，**可进 Git**（团队共享密钥，见 §8）。
- 部署时 `--env-file` 双加载：模板在前、`.local` 在后覆盖（后者优先）。
- **容器运行时密钥（WECHAT/QINIU/支付等）靠 compose `${VAR}` 插值注入，而 compose 插值只认 `--env-file` 指定的文件 + shell 环境（**不会**自动读 `.env.{dev,prod}.local`）→ 启停一律走 `deploy.sh`（`up`/`restart`/`down`，内部 `compose()` 带双 `--env-file`）。裸 `docker compose up` / `docker compose restart` 无 `--env-file` 会让 `${VAR}` 全空 → 容器 build 崩于 `Production env missing required keys`（app 启动期 `src/lib/env.ts` 强校验）或 compose 解析期 `variable not set`。`docker restart <容器>` 保留容器创建时固化的 env，**修不了已坏的空 env**，必须 `up`（recreate）重注入。验证插值是否生效：`docker exec app-claude printenv WECHAT_APP_ID` 非空。（lessons #322）**

### 2.3 容器时区 = `Asia/Shanghai`（lessons #290）
dev 与 prod 的 `app` + `postgres` 容器都在 compose 里设 `TZ=Asia/Shanghai`（postgres 额外 `command: -c timezone=Asia/Shanghai`）。这让 `date-fns` 的 `startOfMonth/startOfDay` 等按上海时区算「本月/本日」，dev/prod 口径一致。**改容器 TZ 是高危操作**：`$queryRaw` 注入 `Date` 时 node-pg 序列化 TZ 与 pg 会话 TZ 必须同步，否则窗口偏移 8 小时。

### 2.4 复合健康门禁（`_verify_app_db_health`，ssh-deploy/compose-only 共用）
`/api/health` 不查 DB（lessons #79），200 只证明 HTTP 在跑。所以部署尾部用三重证据确认 `ems_app` 业务连接真生效：
1. 等 `/api/health` 200（HTTP 通路）；
2. **门禁 1/2**：容器内 `prisma $queryRaw SELECT 1` 成功（证明 DB 连接）；
3. **门禁 2/2**：抓 RFC3339 时间戳起点 → 等 30s（BullMQ outbox-worker every 5s 至少 6 tick）→ 二次 probe 仍成功 + 该窗口内 0 条 `Authentication failed`（防异步路径/连接池失稳）。
任一不过 → 部署 `err` 中止。

---

## 3. 命令速查

```
./deploy.sh [dev|prod] {命令} [--skip-seed]
```

| 命令 | dev | prod | 说明 |
|------|-----|------|------|
| `up` | ✅ | ✅ | `compose up -d` + 显示状态 |
| `down` | ✅ | ✅ | `compose down` |
| `restart` | ✅ | ✅ | 重启 `app-claude` |
| `build` | —（跳过） | ✅ | 本地 native build + `docker build linux/amd64` + 显示镜像大小 |
| `migrate` | ✅ | ✅ | `prisma migrate deploy` + 自动 `set-ems-app-password` |
| `seed` | ✅ | ✅ | dev 跑 `seed.ts`（含测试数据）；prod 跑 `seed-prod.cjs`（幂等基础数据） |
| `set-ems-app-password` | ✅ | ✅ | 幂等同步 `ems_app` LOGIN 密码（migrate/reset 后自动调用） |
| `logs` | ✅ | ✅ | `compose logs -f`（prod 仅 app-claude） |
| `status` | ✅ | ✅ | `compose ps` |
| `deploy` | ✅ | ✅ | dev: up+等就绪；prod: build+up+等就绪+migrate（**本地 compose，非远程**） |
| `ssh-deploy` | — | ✅ | **生产远程部署主命令**：本地 build → 镜像传 VPS → 重启 → migrate → 健康门禁（§5） |
| `compose-only` | — | ✅ | **仅改配置时用**：传 compose + 重启 + 健康门禁，不 build/不传镜像（§6） |
| `db-reset` | ✅ | ✅ | 清空数据重置；prod 7 步含七牛/Meili/Redis（§9，高危） |
| `encrypt` / `decrypt` | ✅ | ✅ | sops + age 加/解密 `.env.X.local`（§8） |
| `tunnel-check` | ✅ | — | 检查 dev Cloudflare Tunnel 健康 |

---

## 4. 日常部署：选哪个？

```
改了什么？
├─ 代码 / Prisma schema / 依赖           → ./redeploy.sh   或  ./deploy.sh prod ssh-deploy
├─ 仅 docker-compose.prod.yml 配置        → ./deploy.sh prod compose-only
│  （TZ / 资源 limit / 环境变量映射，本次无代码改动）
└─ 仅基础数据（角色/字典/优惠政策幂等）   → ./deploy.sh prod seed
```

### 4.1 `./redeploy.sh`（推荐，最常用）★
```bash
./redeploy.sh
```
= `npx tsc --noEmit`（零错误才继续）+ `./deploy.sh prod ssh-deploy`。多一层 TS 类型检查，**有类型错时不会推坏代码上线**。

**失败重试**：SSH 偶尔被远端断开（`Connection closed by ... port 22`），直接重跑即可——Docker layer + rsync delta 让重传接近瞬时。

---

## 5. `ssh-deploy` 完整流程（6 步 + 健康门禁）

`./deploy.sh prod ssh-deploy`（仅 prod）。约 5-10 分钟，全程有失败即 `err` 中止的门禁。

| 步骤 | 动作 | 关键点 |
|------|------|--------|
| 1/6 | 本地 native build | `load_env_for_local_build`（注入占位 env 让 zod 启动校验过）→ `prisma generate` + `npm run build`。**校验 BUILD_ID 变化**，没变则报「build 跳过」（防 Next.js 复用旧产物）。 |
| 2/6 | `docker build --platform linux/amd64` | Mac native 编译 + Docker 只打包（COPY 产物 + 装 amd64 prisma binding），避开 QEMU 模拟（曾 ~25min）。 |
| 3/6 | `docker save` 导出 tar | **不压缩**——让 rsync 块级 delta 生效（保留上版 tar 作 basis，相同 layer 免传）。 |
| 4/6 | `rsync` 增量传 VPS | 传完显式比对本地/远端字节数（macOS openrsync 兼容性兜底）。镜像约 403MB，delta 通常远小于此。 |
| 5/6 | VPS `docker load` | 保留 `.tar` 作下次 basis。 |
| 6/6 | scp compose+`.env.production` → `up -d` → migrate → 密码 → 门禁 | 见下方细节 |

**步骤 6/6 细节**（lessons #168 根因已根治）：
- **永不 scp `.env.production.local`** —— 只传 compose 模板 + `.env.production`；校验 VPS 上 `.env.production.local` 存在/非空/`chmod 600`，缺失则 `err`（防一次性清空 30 个 prod 密钥）。
- `compose up -d`（双 `--env-file`）→ 等 `/api/health` 就绪。
- `migrate deploy`（standalone 镜像无 `.bin` 软链，直接 `node prisma/build/index.js`）。
- `set-ems-app-password` + `restart app-claude`（让 prisma 用新 ems_app 密码重连）。
- `_verify_app_db_health` 复合门禁（§2.4）。
- 幂等 seed（`seed-prod.cjs`，`--skip-seed` 可跳过）。
- `docker image prune -f` 清 dangling（防系统盘膨胀，§11）。

---

## 6. `compose-only`（仅配置变更）★

`./deploy.sh prod compose-only`（仅 prod）。约 1 分钟。

**适用**：改了 `docker-compose.prod.yml`（TZ、资源 limit、环境变量映射等）且**本次无代码 / schema 变更**。
**不适用**：改了代码或新增 migration → 用 `ssh-deploy`。

**做什么**（3 步）：
1. scp compose + `.env.production`（永不传 `.local`）+ 校验 VPS `.env.production.local` 600；
2. `compose up -d`（docker 只重建配置变更的容器，复用现有镜像；无变化则不重建 = 幂等）；
3. 幂等 `set-ems-app-password` + `restart app-claude` + `_verify_app_db_health` 复合门禁。

**不做**：本地 build、镜像打包/传输/load、`migrate`、`seed`、dangling 清理（都不涉及）。

> 与 `ssh-deploy` 共用 `_verify_app_db_health` 健康门禁函数，门禁逻辑单一来源不漂移。

---

## 7. 数据库迁移与 ems_app 密码

```bash
# 仅跑迁移（ssh-deploy 内已含，单独跑用于热修迁移）
./deploy.sh prod migrate     # = migrate deploy + 自动 set-ems-app-password

# 单独同步 ems_app 密码（轮换 EMS_APP_DB_PASSWORD 后，或排查 Authentication failed）
./deploy.sh prod set-ems-app-password
```
- prod 的 `set-ems-app-password` 在 VPS 上 `source .env.production.local` 拿真值跑 `ALTER ROLE`，密码不经本地 shell（不进 ps/history）。
- 排查 `BullMQ Authentication failed`：`set-ems-app-password` → `docker compose restart app-claude`。

---

## 8. 密钥管理（sops + age）

```bash
brew install sops age                       # 首次
age-keygen -o ~/.config/sops/age/keys.txt   # 生成本地私钥（首次）

./deploy.sh prod encrypt     # .env.production.local → .env.production.local.enc（可提交 Git）
./deploy.sh prod decrypt     # .enc → .env.production.local（新成员 onboard / round-trip 验证，自动 chmod 600）
```
- 新成员：把 age **public key** 发给 admin 加入 `.sops.yaml` → admin 重新 encrypt → 新成员 `decrypt`。
- ⚠️ sops dotenv 模式会丢空行和注释（不影响运行，`KEY=VALUE` 严格保留）。

---

## 9. 数据库重置 `db-reset`（高危）

```bash
./deploy.sh prod db-reset    # 交互确认 YES + 七牛 WIPE-QINIU 二次确认 + 输入 admin 密码
```

**prod 7 步**（会清空 DB / 七牛 / Meili / Redis 全部数据）：
1. `pg_dump` 备份 DB → `/opt/ems/backups/ems-before-reset-*.sql.gz`；
2. 七牛 bucket dry-run（列对象数）；
3. `prisma migrate reset --skip-seed`（删全表 + 重跑全部迁移）→ 自动 `set-ems-app-password`；
   - 3b. 显式清空学校字典（`school_dicts` + `campus_schools`，字典由 UI 导入管理）；
4. 七牛 wipe（`--execute`，需输入 `WIPE-QINIU`）；
5. Meili 删全部索引；
6. Redis `FLUSHDB`（清 BullMQ 队列 + repeat scheduler）；
   - 6.5. **docker cp 同步本地最新 seed + seed-data/ 到容器**（避免容器镜像里旧 seed 不生效，lessons #212）；
7. 写入种子（输入 admin 初始密码，≥8 位双输确认）= 6 角色 + admin + 12 课程级别 + 7 优惠政策。

完成后建议立即 smoke test：登录 → 建学生 → 建订单 → offline 支付 → 退费全流程。

**dev `db-reset`**：仅 `migrate reset --force` + `set-ems-app-password` + `prisma db seed`（dev 七牛/Meili/Redis 不动，避免误删测试数据；如需手动清理见命令输出提示）。

---

## 10. 运维命令

```bash
./deploy.sh prod status                      # 容器状态（compose ps）
./deploy.sh prod logs                         # app-claude 实时日志
./deploy.sh prod restart                      # 重启 app-claude

# 数据库备份 / 恢复（手动）
ssh deploy@ems.ben-le.cn "docker exec postgres-claude pg_dump -U ems_prod ems | gzip > /opt/ems/backups/ems-\$(date +%Y%m%d-%H%M%S).sql.gz"
ssh deploy@ems.ben-le.cn "gunzip -c /opt/ems/backups/ems-YYYYMMDD-HHMMSS.sql.gz | docker exec -i postgres-claude psql -U ems_prod ems"
```

容器清单（prod）：`app-claude` / `postgres-claude` / `meilisearch-claude` / `redis-claude` / `chromium-claude` / `caddy-claude`。

---

## 11. 镜像清理（防系统盘膨胀）★

**背景**：每次 `docker load` 让上版 `ems-app:latest` 失去 tag 变成 dangling（约 1.7GB/次）。曾飙到 97% 占用 / 96GB dangling。

**自 2026-05-06，`ssh-deploy` 尾部已自动 `docker image prune -f`**，无需手动维护。下列仅应急：
```bash
ssh deploy@ems.ben-le.cn "docker system df"            # 看 RECLAIMABLE；健康时 dangling=0
ssh deploy@ems.ben-le.cn "docker image prune -f"       # 只删 dangling，安全（拒删运行中镜像引用）
ssh deploy@ems.ben-le.cn "df -h /"                      # 系统盘
```
> `compose-only` 不 `docker load`，不产生 dangling，故不含清理步骤。

---

## 12. VPS 首次搭建（仅一次）

```bash
# 1. Docker
ssh deploy@ems.ben-le.cn
curl -fsSL https://get.docker.com | sh && sudo usermod -aG docker deploy
exit && ssh deploy@ems.ben-le.cn && docker --version

# 2. 目录
mkdir -p /opt/ems/backups

# 3. 上传真值密钥（首次必须人工，之后 ssh-deploy 永不覆盖它）
scp .env.production.local deploy@ems.ben-le.cn:/opt/ems/.env.production.local
ssh deploy@ems.ben-le.cn "chmod 600 /opt/ems/.env.production.local"
```

`.env.production.local` 必备键（按当前 compose + 校验推断）：
```
POSTGRES_USER=ems_prod
POSTGRES_PASSWORD=<openssl rand -base64 32>
POSTGRES_DB=ems
EMS_APP_DB_PASSWORD=<openssl rand -base64 24>   # M2.6 ems_app 非 superuser 业务连接
AUTH_SECRET=<openssl rand -base64 32>
AUTH_URL=https://ems.ben-le.cn
MEILI_MASTER_KEY=<openssl rand -base64 32>
REDIS_PASSWORD=<openssl rand -base64 24>        # BullMQ
QINIU_ACCESS_KEY= / QINIU_SECRET_KEY= / QINIU_BUCKET= / QINIU_CDN_URL=https://cdn.ems.ben-le.cn
WECHAT_APP_ID= / WECHAT_APP_SECRET= / WECHAT_TOKEN= / WECHAT_ENCODING_AES_KEY=
WECHAT_MINI_APP_ID= / WECHAT_MINI_APP_SECRET=
WECHAT_PAY_* / ALIPAY_*                          # 支付（多商户 MERCHANT_<校区拼音>_* 动态键，靠 env_file 全量注入）
CHROMIUM_TOKEN=
```
- 腾讯云安全组放行：TCP 80 + 443 + 22。
- DNS：`ems` A → `42.193.173.31`；`cdn.ems` CNAME → 七牛 CDN。
- 首次部署：`./redeploy.sh` → `./deploy.sh prod db-reset`（写入基础数据 + 设 admin 密码）。

---

## 13. 自动运维（VPS crontab，如已配置）

- **数据库备份**：每天 03:00 → `/opt/ems/scripts/backup.sh` → `backups/`，保留 7 天。
- **健康监控**：每 5 分钟 `curl /api/health`，连续 3 次失败自动 `restart app-claude`。
- **应用内定时任务**：迁移到 BullMQ + Redis（`/admin/jobs` 可视化），见 `docs/cron-catalog.md`。
```bash
ssh deploy@ems.ben-le.cn "crontab -l"
ssh deploy@ems.ben-le.cn "ls -lh /opt/ems/backups/"
```

---

## 14. 故障排查

| 现象 | 原因 | 解决 |
|------|------|------|
| `build 跳过：BUILD_ID 未变化` | Next.js 复用旧产物 | `rm -rf .next` 后重跑 |
| 部署中 `ems_app 业务连接探测失败` | ems_app 密码与 `.env.production.local` 不符 | `./deploy.sh prod set-ems-app-password` + `restart app-claude` |
| 门禁 2/2 `Authentication failed` | ems_app 异步连接不稳 / 密码漂移 | 对比 `docker exec app-claude printenv EMS_APP_DB_PASSWORD \| md5sum` 与 `.env.production.local` |
| 部署后所有 prod 密钥被清空 | 旧 bug：scp 覆盖了 `.env.production.local` | 已根治（永不 scp .local）；如误删用 `/opt/ems/.env.production.local.bak.*` 恢复（lessons #168） |
| dev/prod 同数据「本月」数字不同 | 容器 TZ 不一致（UTC vs Shanghai） | 两端 compose 都设 `TZ=Asia/Shanghai`（lessons #290） |
| `docker compose restart` 刷一屏 `variable not set` | restart 命令没带 `--env-file` | 用 `remote_compose`/`compose` helper（已修） |
| dev `build 崩：Production env missing required keys`（反复重试像「构建很久」） | 容器以空 env 创建：裸 `docker restart`/`compose up` 绕过 `--env-file`，`${WECHAT_*}`/`${QINIU_*}` 插值为空，`&&` 短路 + `restart:unless-stopped` 死循环 | `./deploy.sh dev up` 重建（recreate 注入真实 env）；`docker restart` 修不了坏 env。验证 `docker exec app-claude printenv WECHAT_APP_ID` 非空（lessons #322） |
| 系统盘膨胀至 97% | dangling 镜像堆积 | `docker image prune -f`（ssh-deploy 已自动，§11） |
| 镜像平台不匹配 | Mac arm64 vs VPS amd64 | `docker build --platform linux/amd64`（已内置） |
| cross-platform build ~25min | QEMU 模拟 x86 | 本地 native build + Docker 只打包（已内置，~4min） |
| dev Tunnel 不通 / TLS handshake EOF | Clash fake-ip 陷阱 | `./deploy.sh dev tunnel-check` 诊断（lessons #156） |
| 微信回调非标端口失败 | 微信只允许 80/443 | Caddy 反代（已配置） |
```
