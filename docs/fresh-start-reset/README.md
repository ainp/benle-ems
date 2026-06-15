# EMS 全新起步 · 从零重置 + 重新部署 Runbook

> **目的**：第二轮试迁移前，把**生产环境**彻底清空到「空库 + 全新可自动密钥」的干净状态，再跑迁移。
> **范围**：prod 为主；dev 在 prod 跑完后从 prod 镜像同步（§9）。
> **第三方密钥**（微信 / 支付宝 / 七牛 AK-SK）**沿用现有，不轮换**（它们由第三方后台签发，换了要重配回调 / 重传证书，风险高）。
>
> ⚠️ **高危**：本流程会**永久删除** prod 现有全部业务数据（DB / 七牛文件 / Meili 索引 / Redis 队列）。务必先备份（§4）。
>
> 配套文件（同目录）：
> - `gen-secrets.sh` —— 一键生成/轮换 6 个可自动密钥
> - `env.production.local.template` —— 可填充 `.env.production.local` 模版
> - `CHECKLIST.md` —— 逐项打勾的操作清单（执行时照着勾）
>
> 上游真理源：根目录 `deploy.sh`、`docs/deploy-guide.md`、`docs/secrets.md`、`docs/password-management.md`。本文是「从零」场景的串联，不替代它们。

---

## 与现有密钥体系的关系（先读：本 Runbook 不另起炉灶）

项目**早就有**密码轮换 + `.env` 加密版本管理。本 Runbook **不替代、不重复**它们 —— 它是「工具底座」之上的「**场景编排**」，只额外补了一个以前缺的批量生成工具（`gen-secrets.sh`）。

**凭据分三类**（见 `docs/password-management.md §0`），各有专门的日常轮换工具；本 Runbook 在「从零重置」场景里复用它们：

| 凭据类别 | 日常轮换工具（早已有，照旧用）| 本 Runbook 里的角色 |
|---|---|---|
| ① 应用登录密码（admin 等）| `npm run rotate:admin` | 由 `db-reset` 第 7 步交互式设 admin 初始密码（空库首建）|
| ② DB 连接密码（`ems_app`）| `deploy.sh set-ems-app-password` | `ssh-deploy` / `db-reset` 内部自动调用 |
| ③ 基础设施密钥（PG/Redis/Auth/Meili/Chromium）| 以前**手动逐个** `openssl rand` 填 | **`gen-secrets.sh`（本 Runbook 新增）一键批量生成** |
| （贯穿三类）**加密版本管理** | `deploy.sh encrypt/decrypt` → sops+age → `.env.*.local.enc` 入库 | 生成新密钥后 §7.4 仍走 `encrypt` 入库 —— **新值的最终归宿** |

**调用链**（主路径全程在调用老命令，新工具只占一格）：

```
decrypt(老) → gen-secrets --merge(新) → scp → 销毁数据卷 →
  ssh-deploy --skip-seed(老) → db-reset(老：交互设 admin 密码 + 七牛 wipe + set-ems-app-password) →
    encrypt(老) → commit .enc
                   └── 新密钥最终沉淀进 sops 加密版本管理（=你已有的那套，权威存储）
```

> 关键：不管谁改了哪个密钥，**最后都要 `encrypt` 回 `.enc` 才算「记录在案」**，否则新值只活在 VPS/本地明文里，换机即丢。sops 加密 `.enc` 始终是权威归宿，本 Runbook 是它的一个调用方。
> **日常轮换不受影响**：忘密码 → `rotate:admin`、换 DB 密码 → `set-ems-app-password`，照旧用老命令，无需本 Runbook。

**与「迁移数据」的关系 = 时序前置，非耦合**：迁移脚本（`scripts/migrate-legacy/`）和密钥/加密本身不耦合。第二轮试迁移 = 先「环境准备」（本 Runbook：重置数据 + 轮换密钥 + encrypt 入库）→ 再「灌数据」（`migrate-legacy` + `verify-migrate-*`，在干净 + 密钥全新的环境上跑，见 §8）。轮换/加密是环境准备的一部分，不是迁移本身的步骤。

---

## 0. 一页速览（TL;DR — 懂原理者照抄）

```bash
# ===== Phase 1：轮换密钥 + 重置基础设施（rotate secrets + 销毁数据卷）=====
# (本地) 1. 还原现有 prod 明文（拿到第三方密钥）
./deploy.sh prod decrypt                                   # → 本地 .env.production.local（含真实第三方）

# (本地) 2. 轮换 6 个可自动密钥，第三方原样保留
bash docs/fresh-start-reset/gen-secrets.sh --merge .env.production.local
# 核对后：
mv .env.production.local.new .env.production.local         # 新密钥就位（本地）
#  → 立刻把新密钥存进 Google 密码管理器！

# (本地) 3. 备份现有 prod DB（escape hatch）
ssh deploy@ems.ben-le.cn "docker exec postgres-claude pg_dump -U ems_prod ems | gzip > /opt/ems/backups/ems-pre-fresh-\$(date +%Y%m%d-%H%M%S).sql.gz"

# (本地→VPS) 4. 新 .env 放到 VPS（一次性人工，deploy.sh 永不代劳）
scp .env.production.local deploy@ems.ben-le.cn:/opt/ems/.env.production.local
ssh deploy@ems.ben-le.cn "chmod 600 /opt/ems/.env.production.local"

# (VPS) 5. 销毁三个数据卷（POSTGRES_PASSWORD 唯一真正轮换点；保留 caddy 证书卷！）
ssh deploy@ems.ben-le.cn '
  cd /opt/ems &&
  docker compose -f docker-compose.prod.yml down &&
  docker volume ls --format "{{.Name}}" | grep -E "(postgres_data_prod|meilisearch_data_prod|redis_data_prod)$" |
    xargs -r docker volume rm
'

# (本地) 6. 全新部署：build + up（新密钥生效）+ migrate + set-ems-app-password + 健康门禁
#    ⚠️ 必须 --skip-seed：空库跑 seed-prod 会因「无 admin 且未传初始密码」exit(1)，连带把整个 ssh-deploy 中止。
#       redeploy.sh 不带此参数（且不透传），故硬重置不用它；下面手动加 tsc 保留它原有的类型检查守卫。
npx tsc --noEmit && ./deploy.sh prod ssh-deploy --skip-seed

# ===== Phase 2：重置业务数据 + 七牛 + 写种子（设 admin 密码）=====
# (本地) 7. 规范重置（含七牛 wipe + 交互式设 admin 密码 + 基础数据 seed）
./deploy.sh prod db-reset                                  # 输 YES / WIPE-QINIU / admin 初始密码(≥8位双输)

# (本地) 8. 加密入库新密钥 + 提交
./deploy.sh prod encrypt
git add .env.production.local.enc && git commit -m "chore(secrets): 第二轮试迁移前轮换可自动密钥"

# 9. 验收 smoke + 跑试迁移 + dev 镜像同步（见 §8 / §9）
```

> 不需要轮换 `POSTGRES_PASSWORD` 的话，可跳过第 5 步（不销毁卷），其余密钥仍会轮换 —— 见 §3「两种力度」。

---

## 1. 重置什么 / 保留什么

| 重置（清空/轮换）✅ | 保留（不动）⛔ |
|---|---|
| PostgreSQL 全部业务数据（DB） | Let's Encrypt 证书（`caddy_data` / `caddy_config` 卷）|
| 七牛 bucket 全部文件（CDN 对象）| 第三方密钥：微信 / 支付宝 / 七牛 AK-SK |
| Meilisearch 全部索引 | 微信支付证书 `/opt/ems/certs/apiclient_key.pem`（卷外文件）|
| Redis（BullMQ 队列 + repeat scheduler）| VPS 系统 / Docker 引擎 / 安全组 / DNS |
| 6 个可自动密钥（见 §5）| 代码仓库 / 迁移历史（迁移会重新跑一遍）|
| `admin` 登录密码（db-reset 重新设）| `docker-compose.prod.yml` / Caddyfile 配置 |

---

## 2. 必须先懂的 4 个机制（避开 90% 的坑）

1. **`POSTGRES_PASSWORD` 只在「空卷首次初始化」时写入**（Postgres 官方镜像行为）。卷已存在时，改 env 里的密码**不会**真正改库内密码 → **要真正轮换它，必须销毁 `postgres_data_prod` 卷**（Phase 1 第 5 步）。其余 5 个密钥靠重启/`ALTER ROLE` 即可轮换，不依赖销毁卷。
2. **`ems_app` 是非 superuser 业务连接**（RLS 第二道防线，lessons #209/#211）。它由迁移 `20260520210100_create_ems_app_role` 创建、`set-ems-app-password` 设密码。空卷 `migrate deploy` 会重建它 → 所以销毁卷后整链能跑通。
3. **`.env.production.local` 永远人工 scp 到 VPS**，`deploy.sh` 绝不代传（lessons #168：曾因整文件 scp 覆盖把 30 个 prod 密钥清空）。新密钥就位是 Phase 1 第 4 步的人工动作。
4. **连接串裸插密码** → DB/Redis 密码必须 URL-safe（无 `/ + = @ :`）。`gen-secrets.sh` 已强制 `A-Za-z0-9`/hex，不要手填 base64。

---

## 3. 两种重置力度（默认选「硬重置」）

| | 软重置 | 硬重置（本 Runbook 主线）|
|---|---|---|
| 命令 | 仅 `./deploy.sh prod db-reset` | 销毁数据卷 + `ssh-deploy --skip-seed` + `db-reset` |
| DB 数据 | 清空（migrate reset 重建表）| 清空（卷重建，连 cluster 都是新的）|
| `POSTGRES_PASSWORD` | **不变**（卷里旧密码仍生效）| **真正轮换**（空卷按新密码初始化）|
| 其余 5 个密钥 | 轮换（需先把新 `.env` 放 VPS + 重启）| 轮换 |
| 七牛 / Meili / Redis | 清空 | 清空 |
| 风险 / 耗时 | 低 / ~5 分钟 | 中 / ~15 分钟 |
| 适用 | 只想清数据、DB 超级密码可不换 | **「所有敏感数据都重置」的真·从零** |

> 你的目标是「所有能重置的都从零开始」→ 用**硬重置**。若临场觉得销毁卷太重，可降级软重置（跳过 Phase 1 第 5 步），`POSTGRES_PASSWORD` 保持现值即可（它只在 VPS 内网 + 127.0.0.1 暴露，风险本就低）。

---

## 4. 前置检查（动手前 10 分钟）

```bash
# ⚠️ 若本机 ssh 被 shell wrapper 包装（如 zsh 把 ssh 包成函数），非交互/脚本环境里裸 ssh/scp 会失效
#    → 用 `command /usr/bin/ssh` / `command /usr/bin/scp` 兜底；deploy.sh 自带 bash shebang、内部裸 ssh -p 不受影响。
# 本地工具齐全
openssl version && docker --version && node -v && sops --version && age --version

# VPS 可达
ssh deploy@ems.ben-le.cn 'echo ok && docker ps --format "{{.Names}}"'

# 确认 VPS 现有 .env.production.local 存在（备份基线）
ssh deploy@ems.ben-le.cn 'ls -l /opt/ems/.env.production.local && stat -c %a /opt/ems/.env.production.local'   # 应 600

# 确认能解密（age 私钥在位）—— 这是拿到第三方密钥的前提
test -f ~/.config/sops/age/keys.txt && echo "age key ok" || echo "❌ 缺 age 私钥，先从 Google 密码管理器恢复"
```

**双保险备份**（Phase 1 第 3 步会再备一次，这里先备一份在手边）：

```bash
ssh deploy@ems.ben-le.cn "docker exec postgres-claude pg_dump -U ems_prod ems | gzip > /opt/ems/backups/ems-pre-fresh-\$(date +%Y%m%d-%H%M%S).sql.gz"
ssh deploy@ems.ben-le.cn "ls -lh /opt/ems/backups/ | tail -3"
```

---

## 5. 第一步：生成全新敏感数据（`.env`）

### 5.1 轮换哪些（6 个可自动密钥）

| KEY | 用途 | 生成方式（gen-secrets.sh）|
|---|---|---|
| `POSTGRES_PASSWORD` | PG superuser（`ems_prod`），DIRECT_URL | URL-safe alnum 40 |
| `EMS_APP_DB_PASSWORD` | `ems_app` role，DATABASE_URL | URL-safe alnum 40 |
| `REDIS_PASSWORD` | Redis requirepass + REDIS_URL | URL-safe alnum 32 |
| `AUTH_SECRET` | Auth.js 会话签名 | URL-safe alnum 48（≈285 bit）|
| `MEILI_MASTER_KEY` | Meilisearch 主密钥 | URL-safe alnum 40 |
| `CHROMIUM_TOKEN` | PDF 渲染服务鉴权 | hex 32 |

> 微信 / 支付宝 / 七牛 AK-SK **不在此列**（沿用现有）。

### 5.2 推荐流程：`--merge`（保留第三方，只换这 6 个）

```bash
# 0) ⚠️ 定 merge base：VPS 现行 .env 才是权威——.enc 可能滞后（实测遇 AUTH_SECRET/MEILI_MASTER_KEY/
#    POSTGRES_PASSWORD 在 VPS 轮换过但没 encrypt 回 .enc）。先备份本地已有明文，再拉 VPS 现行版做 base。
[ -f .env.production.local ] && cp -p .env.production.local ".env.production.local.bak.$(date +%Y%m%d-%H%M%S)"
scp deploy@ems.ben-le.cn:/opt/ems/.env.production.local .env.production.local   # VPS 现行 = 权威 base
chmod 600 .env.production.local
#  可选核对 .enc 滞后了哪些（只比 KEY 名，不打印值）：
#    sops --input-type dotenv -d .env.production.local.enc > /tmp/enc.dec
#    diff <(grep -oE '^[A-Z_]+=' .env.production.local|sort) <(grep -oE '^[A-Z_]+=' /tmp/enc.dec|sort)
#  （VPS 不可达时才退回：./deploy.sh prod decrypt —— 它给的是上次 encrypt 的快照，可能旧）

# 1) 仅轮换 6 个可自动密钥，第三方原样保留
bash docs/fresh-start-reset/gen-secrets.sh --merge .env.production.local
#    → ./.env.production.local.new（chmod 600）

# 2) 核对：应只有这 6 行变化（cut KEY 名，对值含 = 也健壮）
diff <(grep -E '^[A-Z_]' .env.production.local|sort) <(grep -E '^[A-Z_]' .env.production.local.new|sort) \
  | grep -E '^[<>]' | sed -E 's/^[<>] //' | cut -d= -f1 | sort -u   # 应恰好 6 个 ROTATE_KEYS

# 3) 就位
mv .env.production.local.new .env.production.local
```

**立刻把新密钥存进 Google 密码管理器**（用户偏好；丢了只能再轮换）：

```bash
grep -E '^(POSTGRES_PASSWORD|EMS_APP_DB_PASSWORD|REDIS_PASSWORD|AUTH_SECRET|MEILI_MASTER_KEY|CHROMIUM_TOKEN)=' .env.production.local
```

### 5.3 备选：全新文件 / 只看密钥

```bash
# 没有现成 .local 时，用模版生成（第三方留占位，手动补）
bash docs/fresh-start-reset/gen-secrets.sh                 # → ./.env.production.local.new

# 只想要 6 个新密钥打印出来自己粘贴
bash docs/fresh-start-reset/gen-secrets.sh --print
```

> 输出文件名 `.env.production.local.new` 已被 `.gitignore`（`.env.production.local.*`）命中，且 pre-commit `check-secrets.mjs` 兜底拦截 —— 绝不会进 Git。

---

## 6. 第二步：把新 `.env` 放到 VPS（一次性人工）

```bash
scp .env.production.local deploy@ems.ben-le.cn:/opt/ems/.env.production.local
ssh deploy@ems.ben-le.cn "chmod 600 /opt/ems/.env.production.local"
ssh deploy@ems.ben-le.cn "stat -c %a /opt/ems/.env.production.local"     # 必须 600
```

> ⚠️ 顺序要点：新 `.env` 必须在 Phase 1「销毁卷 + 重新 up」**之前**就位，Postgres 空卷初始化才会用新 `POSTGRES_PASSWORD`。

---

## 7. 第三步：硬重置（销毁数据卷 → 重新部署 → 规范重置）

### 7.1 Phase 1 — 销毁三个数据卷（保留 caddy 证书卷）

```bash
ssh deploy@ems.ben-le.cn 'cd /opt/ems && docker compose -f docker-compose.prod.yml down'

# 先看清楚卷名（项目前缀可能是 ems_ 等），只删数据卷，绝不碰 caddy_*
ssh deploy@ems.ben-le.cn 'docker volume ls --format "{{.Name}}"'

ssh deploy@ems.ben-le.cn '
  docker volume ls --format "{{.Name}}" |
    grep -E "(postgres_data_prod|meilisearch_data_prod|redis_data_prod)$" |
    xargs -r docker volume rm
'
```

> ❌ **绝不用 `docker compose down -v`** —— 它会连 `caddy_data`（Let's Encrypt 证书）一起删，证书重签可能撞 rate limit 导致一段时间 HTTPS 不可用。

### 7.2 Phase 1 — 全新部署（务必 `--skip-seed`，不要用 `redeploy.sh`）

```bash
npx tsc --noEmit && ./deploy.sh prod ssh-deploy --skip-seed
```

> ⚠️ **为什么不能用 `./redeploy.sh`**：它内部是**不带参数**的 `./deploy.sh prod ssh-deploy`，而 ssh-deploy 末尾有一步幂等 seed（`deploy.sh:520`，**无 `|| warn` 兜底**）。在**空库**上，`seed-prod.cjs` 会走「admin 不存在且未传 `ADMIN_INITIAL_PASSWORD`」分支 → `process.exit(1)`（`seed-prod.cjs:124-127`）→ 因 `deploy.sh` 顶部 `set -euo pipefail`，**整个部署在 seed 步骤被中止**（健康门禁前功尽弃）。
> `--skip-seed` 跳过这一步；admin 密码 + 基础数据交给 Phase 2 的 `db-reset` 规范写入。手动加 `npx tsc --noEmit` 是为补回 `redeploy.sh` 原有的类型检查守卫。

`ssh-deploy --skip-seed` 会：本地 build → 镜像传 VPS → `compose up -d`（**Postgres 空卷按新 `POSTGRES_PASSWORD` 初始化** / Redis 用新密码 / Meili 用新 key）→ `migrate deploy`（空库重跑全部迁移，重建 `ems_app` role）→ `set-ems-app-password`（设 `ems_app` 新密码）→ restart app → 复合健康门禁（lessons #79：`/api/health` 不够，需 `prisma $queryRaw` + 30s 日志窗口 0 条 `Authentication failed`）→ **跳过 seed**。

> 此刻 DB 已是「空表 + 全新密钥 + 无基础数据」，七牛也还没清 → 进 Phase 2 由 `db-reset` 统一处理。

### 7.3 Phase 2 — 规范重置（七牛 wipe + admin 密码 + 基础数据）

```bash
./deploy.sh prod db-reset
```

交互三连：① 输 `YES` ② 七牛二次确认输 `WIPE-QINIU` ③ 输 `admin` 初始密码（≥8 位，无回显，双输确认）。

它做（对刚重建的空 cluster 而言，migrate/meili/redis 步骤是无害幂等，**净新增价值 = 七牛清空 + 设 admin 密码 + 写基础数据**）：
1. 备份 DB（此刻为空，trivial）→ `/opt/ems/backups/`
2. 七牛 dry-run 列对象数
3. `migrate reset` + `set-ems-app-password`（+ 显式清空学校字典）
4. **七牛 wipe**（清掉旧 CDN 文件）
5. Meili 删全部索引
6. Redis FLUSHDB
7. 同步本地最新 seed 到容器 + 写种子（6 角色 + admin + 12 课程级别 + 7 优惠政策）

> db-reset 从**本地** `.env.production.local` 读 `QINIU_*` 跑 wipe 脚本 —— 所以本地必须留着 §5 那份明文。全程结束后可 `shred`/删除本地明文（需要时 `./deploy.sh prod decrypt` 再还原）。

### 7.4 加密入库新密钥

```bash
./deploy.sh prod encrypt                                   # → 更新 .env.production.local.enc
git add .env.production.local.enc
git commit -m "chore(secrets): 第二轮试迁移前轮换可自动密钥（PG/ems_app/Redis/Auth/Meili/Chromium）"
git push
```

---

## 8. 第四步：验收 smoke + 跑第二轮试迁移

**先 smoke，确认干净环境可用**（用刚设的 admin 密码登录 `https://ems.ben-le.cn`）：
- 登录 → 建学生 → 建订单 → offline 支付 → 退费走通一遍。
- 上传一张图（验七牛直传 + CDN）。
- `./deploy.sh prod status` 六容器全 Healthy。

确认健康后，按既有迁移流程跑**第二轮试迁移**（`scripts/migrate-legacy/`，详见 `tasks/plan_data_migration.md` / MEMORY 的「数据迁移工程」）。迁移每个 phase 都有配套 `scripts/verify-migrate-phaseN-*.mjs`，跑完逐个核对。

> 经验：试迁移**先在 dev 跑一遍当彩排**再上 prod，比直接 prod 安全。若坚持「prod 为主」，至少保证 §4 的备份在手。

---

## 9. dev 从 prod 镜像同步（prod 跑完之后）

项目铁律：**dev 必须是 prod 的完整镜像**（非 `seed.ts`）。prod 试迁移跑完后同步 dev：

```bash
# 1) 从 prod dump（已重置 + 试迁移后的 prod）
ssh deploy@ems.ben-le.cn "docker exec postgres-claude pg_dump -U ems_prod --no-owner --no-acl ems | gzip" > /tmp/prod-mirror.sql.gz

# 2) dev 起来 + 清空 dev 库（dev 卷 postgres_data_dev）
./deploy.sh dev up
docker exec postgres-claude psql -U ems -d ems -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"

# 3) 导入（--no-owner 规避 prod/dev role 名差异）
gunzip -c /tmp/prod-mirror.sql.gz | docker exec -i postgres-claude psql -U ems -d ems

# 4) dev 的 ems_app 密码按 dev .env 重设 + 重启
./deploy.sh dev set-ems-app-password
./deploy.sh dev restart

# 5) 重建 dev 搜索索引
node scripts/reindex-search.mjs        # 或对应 dev 入口（见 scripts/）

rm -f /tmp/prod-mirror.sql.gz
```

> dev 七牛 bucket 是 `ems-dev`（与 prod `ems-prod` 物理隔离）；图片 URL 指向 prod CDN，dev 端只读展示通常够用。如需 dev 端可上传，按需单独处理。
> 上述 dump/restore 为参考流程，按你现有镜像习惯微调即可。

---

## 10. 出错了怎么办（回滚）

| 现象 | 处理 |
|---|---|
| 销毁卷后想反悔 | 用 §4 的 `ems-pre-fresh-*.sql.gz`：`up -d` 起空库 → `migrate deploy` → `gunzip -c 备份 \| docker exec -i postgres-claude psql -U ems_prod ems` |
| 部署门禁报 `ems_app 业务连接探测失败` | `./deploy.sh prod set-ems-app-password` → `ssh ... 'cd /opt/ems && docker compose -f docker-compose.prod.yml restart app-claude'` |
| 门禁 30s 窗口仍有 `Authentication failed` | 对比 `docker exec app-claude printenv EMS_APP_DB_PASSWORD \| md5sum` 与 VPS `.env.production.local` 是否一致 |
| `db-reset` 七牛 wipe 报缺 `QINIU_*` | 本地 `.env.production.local` 缺第三方 → 重新 `./deploy.sh prod decrypt` 后 `--merge` |
| HTTPS 挂了 | 多半误删了 `caddy_data` 卷 → 等 Caddy 重新签发（注意 LE rate limit），别反复重启 |
| 全站 0 行 / RLS 异常 | 确认 `ENABLE_RLS=true`（恒 true，关闭即全挂） |

---

## 11. 完成判据

- [ ] 六容器全 Healthy（`./deploy.sh prod status`）
- [ ] admin 用新密码能登录 `https://ems.ben-le.cn`
- [ ] DB 仅有基础数据（6 角色 / 12 课程级别 / 7 优惠政策 / 1 admin），无旧业务残留
- [ ] 七牛 bucket 对象数 = 0（迁移前）；Meili 索引已重建；Redis 队列干净
- [ ] 新密钥已存 Google 密码管理器 + `.env.production.local.enc` 已提交
- [ ] 本地明文 `.env.production.local` 处理妥当（保留或 shred）
- [ ] 试迁移各 phase `verify-migrate-*` 全绿
