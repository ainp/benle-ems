# 从零重置 · 执行清单（照着勾）

> 配合 `README.md`。每步勾完再进下一步。高危步骤已标 ⚠️。

## 前置（§4）
- [ ] `openssl / docker / node / sops / age` 就绪
- [ ] `ssh deploy@ems.ben-le.cn` 可达，六容器在跑
- [ ] age 私钥在位（`~/.config/sops/age/keys.txt`）
- [ ] 已备份现有 prod DB → `/opt/ems/backups/ems-pre-fresh-*.sql.gz`

## Phase 1：轮换密钥 + 销毁卷（§5–§7.2）
- [ ] 定 merge base：备份本地已有明文 + `scp` VPS 现行版（`.enc` 可能滞后）→ diff 核对 KEY 集合（VPS 不可达才退回 `decrypt`）
- [ ] `gen-secrets.sh --merge .env.production.local` 轮换 6 个密钥
- [ ] `diff` 核对：仅 6 行变化
- [ ] `mv .env.production.local.new .env.production.local`
- [ ] 🔐 新密钥已存 Google 密码管理器
- [ ] scp 新 `.env` 到 VPS + `chmod 600` + `stat` 验 600
- [ ] ⚠️ `docker compose ... down`（不带 `-v`）
- [ ] ⚠️ `docker volume rm` 仅删 postgres/meili/redis 数据卷（**确认未碰 caddy_***）
- [ ] `npx tsc --noEmit && ./deploy.sh prod ssh-deploy --skip-seed` 全新部署 → 健康门禁通过
      （⚠️ **不要用 `./redeploy.sh`**：空库 seed 会 `exit(1)` 中止部署；seed 留给下一步 db-reset）

## Phase 2：重置数据 + 七牛 + 种子（§7.3–§7.4）
- [ ] `./deploy.sh prod db-reset`：输 `YES`
- [ ] ⚠️ 七牛二次确认输 `WIPE-QINIU`
- [ ] 设 `admin` 初始密码（≥8 位，双输）→ 🔐 存 Google 密码管理器
- [ ] `./deploy.sh prod encrypt` + 提交 `.enc`

## 验收 + 迁移（§8）
- [ ] smoke：登录 → 建学生 → 建订单 → offline 支付 → 退费 → 传图
- [ ] `./deploy.sh prod status` 六容器 Healthy
- [ ] 跑第二轮试迁移 + `verify-migrate-*` 逐 phase 全绿

## 收尾（§9–§11）
- [ ] dev 从 prod 镜像同步（如需）
- [ ] 本地明文 `.env.production.local` 处理（保留 / shred）
- [ ] 完成判据（README §11）逐项确认
