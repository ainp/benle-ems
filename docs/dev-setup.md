# 开发环境搭建指南

从零开始到能 push 一行代码的完整流程。

## 0. 先决条件

| 工具 | 用途 | 安装 |
|------|------|------|
| Docker Desktop | 容器运行时 | https://docker.com |
| Node.js 22 | tsc/tsx/脚本本地跑 | `brew install node@22` |
| sops 3.13+ | 解密团队 env | `brew install sops` |
| age 1.3+ | sops 的加密后端 | `brew install age` |
| (可选) Clash | 翻墙工具 | 任意 |

## 1. 克隆仓库

```bash
git clone <repo> ems-claude
cd ems-claude
npm install
```

## 2. 解密团队 env（关键步骤）

`.env.development.local` 不在 Git 里，sops 加密版本是 `.env.development.local.enc`。

### 首次配置 age private key

如果你是新成员：

1. `age-keygen -o ~/.config/sops/age/keys.txt` 生成你自己的密钥对
2. `chmod 600 ~/.config/sops/age/keys.txt`
3. `grep "public key" ~/.config/sops/age/keys.txt` 拷贝 public key
4. 联系 admin（吕静建）把你的 public key 加入 `.sops.yaml` 的 `age:` 列表
5. admin 执行 `sops updatekeys .env.development.local.enc .env.production.local.enc`
6. admin 把更新后的 `.enc` 提交 Git
7. 你 `git pull` 后即可解密

### 解密

```bash
./deploy.sh dev decrypt          # → 生成 .env.development.local
./deploy.sh prod decrypt         # → 生成 .env.production.local（需对应 age key 权限）
```

详细见 [docs/secrets.md](./secrets.md)。

## 3. 启动开发环境

```bash
./deploy.sh dev up
```

启动后含 5 个容器：
- `postgres-claude` (PostgreSQL 16) → 20432
- `meilisearch-claude` (v1.11) → 20700
- `redis-claude` (Redis 7) → 26379（环回）
- `chromium-claude` (browserless) → 20800（环回）
- `app-claude` (Next.js 15) → 20300
- `tunnel-claude` (cloudflared) → 见 §6

访问 https://ems-dev-claude.ben-le.net（Cloudflare Tunnel 代理）

## 4. 首次初始化数据

```bash
docker exec app-claude npx prisma migrate deploy
docker exec app-claude npx prisma db seed
```

## 5. 开发循环

```bash
# 改代码
# 重启容器触发重新 build（CLAUDE.md 铁律：dev 必须容器跑，不用 npm run dev）
docker restart app-claude

# 看日志
./deploy.sh dev logs

# 单跑 tsc 校验类型（dev 容器内 SKIP_TYPECHECK=true，主机单跑）
npx tsc --noEmit
```

> ⚠️ **`docker restart app-claude` 仅在容器已由 `./deploy.sh dev up` 正确创建时才安全**：它保留容器现有 env、重跑 `npm install && build`，日常改代码靠它没问题。但若 build 报 `Production env missing required keys`，说明容器 env 注入坏了（多半被裸 `docker compose up` / `docker restart` 在无 `--env-file` 的情况下重建过）——`docker restart` 保留的是坏掉的空 env，**修不好**，必须 `./deploy.sh dev up` 重建（recreate 才会重新注入真实密钥）。原理：compose 的 `${WECHAT_APP_ID}`/`${QINIU_*}` 等运行时密钥靠 `--env-file` 插值，而 docker compose **不会**自动读 `.env.development.local`，只有 `deploy.sh` 的 `compose()` 才带双 `--env-file`。详见 §9 与 lessons #322。

## 6. ⚠️ Cloudflare Tunnel + Clash 兼容性陷阱（lessons #156 必读）

**症状**：`https://ems-dev-claude.ben-le.net` 返回 CF 530（origin unreachable）；`docker logs tunnel-claude` 持续 `TLS handshake with edge error: EOF`。

**根因**：Clash Verge fake-ip DNS 模式把 `*.argotunnel.com` 解析成 `198.18.0.0/15` 假 IP，cloudflared 容器 DNS 走 host → Clash → 假 IP → 出代理握手失败。

### 修复（Clash 配置必须加 fake-ip-filter）

```yaml
# Clash config
dns:
  enable: true
  enhanced-mode: fake-ip
  fake-ip-filter:
    - '+.argotunnel.com'    # cloudflared edge 一级
    - '+.cftunnel.com'      # cloudflared edge 备用
    # ... 其他必要域名
```

**注意**：`+` 匹配所有子域名（含多级），`*` 只匹配一级。**始终用 `+`**。

修改 Clash 配置后必须：

```bash
docker restart tunnel-claude   # 清容器内 DNS 缓存
./deploy.sh dev tunnel-check   # 验证健康
```

## 7. dev 与 prod 凭据隔离（重要安全约定）

| 凭据 | dev 是否真实 | 隔离方式 |
|------|--------------|---------|
| **微信支付** MCH/APIKey | ❌ MOCK 字符串 | 代码层 `src/lib/wechat-pay.ts` `isDev` 短路 |
| **支付宝** AppID/私钥 | ❌ MOCK 字符串 | 代码层 `src/lib/alipay.ts` `isDev` 短路 |
| **微信小程序** AppID/Secret | ✅ 用 prod | 仅读 openid，不动财 |
| **微信服务号** AppID/Secret | ✅ 用 prod | 仅消息回调测试 |
| **七牛云** AK/SK | ✅ 用 prod | bucket 隔离到 `ems-dev`（中期升级到独立 AK） |
| **DB / Auth / Meili / Redis** | 弱密码 | dev 内网隔离 |

dev 创建订单时 console 会打印 `[wechat-pay MOCK dev]` 前缀日志便于追踪。

## 8. 常用命令速查

| 命令 | 作用 |
|------|------|
| `./deploy.sh dev up` | 启动所有 dev 容器 |
| `./deploy.sh dev logs` | 看 app 日志 |
| `./deploy.sh dev restart` | 重启 app（不重启依赖） |
| `./deploy.sh dev tunnel-check` | 检查 Tunnel 健康 |
| `./deploy.sh dev decrypt` | sops 解密 .env.development.local |
| `./deploy.sh dev encrypt` | 加密为 .enc 提交 Git |
| `./deploy.sh dev db-reset` | 重置 dev DB |
| `docker restart app-claude` | 仅重启 app 容器（代码改后触发 build）。**前提：容器已由 `deploy.sh dev up` 正确创建**；若 build 报 env missing 改用 `up` 重建（lessons #322） |
| `docker exec app-claude npx prisma studio` | 浏览 DB |

## 9. troubleshooting

| 症状 | 可能原因 | 处理 |
|------|---------|------|
| 启动后访问 530 | Clash fake-ip | §6 加 fake-ip-filter |
| 401 重定向到 /login | Next.js chunk hash 漂移 | `docker restart app-claude` 重建 |
| `sops 解密失败 no master key` | age key 文件路径不对 | `SOPS_AGE_KEY_FILE=~/.config/sops/age/keys.txt` |
| `env 校验失败` 启动崩 | 缺必填字段 | 看错误信息 → 补齐 `.env.development.local` |
| `build 崩：Production env missing required keys` | 容器以空 env 创建：裸 `docker restart`/`compose up` 绕过 `--env-file`，`${WECHAT_*}`/`${QINIU_*}` 插值为空 | `./deploy.sh dev up` 重建（recreate 才注入真实 env）；`docker restart` 修不了坏 env。验证：`docker exec app-claude printenv WECHAT_APP_ID` 非空（lessons #322） |
| Prisma migrate 报"schema 已存在" | DB 残留 | `./deploy.sh dev db-reset` 重置 |

## 10. 进阶

- BullMQ 任务：访问 https://ems-dev-claude.ben-le.net/admin/jobs（仅 super_admin）
- 数据库直连：`docker exec -it postgres-claude psql -U ems -d ems`
- Redis 直连：`docker exec -it redis-claude redis-cli -a $REDIS_PASSWORD`
- 七牛 dev bucket 清空：`node scripts/wipe-qiniu-bucket.mjs --execute`（dev bucket 名不含 prod，无需 `--i-know-this-is-prod`）
