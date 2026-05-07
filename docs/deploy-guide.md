# EMS 生产环境部署手册

## 1. 环境信息

| 项目 | 值 |
|------|------|
| VPS | 腾讯云 ems.ben-le.cn (42.193.173.31, Debian 12, 2核4G) |
| SSH | `ssh deploy@ems.ben-le.cn` |
| 主域 | `https://ems.ben-le.cn` (Caddy + Let's Encrypt) |
| CDN 域 | `https://cdn.ems.ben-le.cn` (七牛 + TrustAsia DV) |
| 数据目录 | `/opt/ems/` |

## 2. VPS 首次搭建（仅执行一次）

### 2.1 安装 Docker
```bash
ssh deploy@ems.ben-le.cn
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker deploy
# 重新登录使 docker 组生效
exit && ssh deploy@ems.ben-le.cn
docker --version
```

### 2.2 创建目录结构
```bash
mkdir -p /opt/ems/{certs,logs,backups,data}
chmod 700 /opt/ems/certs
```

### 2.3 生成密钥文件
```bash
# 生成三个随机密钥
PG_PASS=$(openssl rand -base64 32)
AUTH_SEC=$(openssl rand -base64 32)
MEILI_KEY=$(openssl rand -base64 32)

cat > /opt/ems/.env.production.local << EOF
POSTGRES_USER=ems_prod
POSTGRES_PASSWORD=${PG_PASS}
POSTGRES_DB=ems
AUTH_SECRET=${AUTH_SEC}
MEILI_MASTER_KEY=${MEILI_KEY}

# 微信/七牛/支付宝（按需填入）
WECHAT_APP_ID=
WECHAT_APP_SECRET=
WECHAT_MINI_APP_ID=
WECHAT_MINI_APP_SECRET=
QINIU_ACCESS_KEY=
QINIU_SECRET_KEY=
QINIU_BUCKET=
QINIU_CDN_URL=
EOF

chmod 600 /opt/ems/.env.production.local
echo "密钥已生成，请妥善保存以下信息："
echo "POSTGRES_PASSWORD=${PG_PASS}"
echo "AUTH_SECRET=${AUTH_SEC}"
echo "MEILI_MASTER_KEY=${MEILI_KEY}"
```

### 2.4 腾讯云安全组
放行入站端口：
- TCP 80 + 443（Caddy 反代）
- TCP 22（SSH，默认已开）

### 2.5 DNS 解析
腾讯云 DNS：
- A 记录：`ems` → `42.193.173.31`（已生效）
- CNAME 记录：`cdn.ems` → 七牛 CDN 域名

---

## 3. 日常部署（每次代码更新）

### 3.1 一键部署（推荐）★

```bash
./redeploy.sh
```

最常用的部署入口。等价于 `npx tsc --noEmit + ./deploy.sh prod ssh-deploy`，但多一层 TypeScript 类型检查保护，**有错时不会推坏代码上线**。

**输出示例：**
```
▶ 1/2 TypeScript 检查
✓ TypeScript 零错误
▶ 2/2 生产部署（local build → image → scp → remote restart → migrate → seed）
... [部署日志] ...
✓ 全部完成 — https://ems.ben-le.cn
```

**失败重试**：SSH 传输偶尔被 VPS 端断开（出现 `Connection closed by ... port 22`），直接重跑 `./redeploy.sh` 即可——Docker layer 缓存让 build 接近瞬时，整体只需 1-2 分钟。

### 3.2 仅构建镜像（不部署）
```bash
./deploy.sh prod build
```
自动执行本地 native build + Docker 打包，构建完成后显示镜像大小。适用于本地验证构建是否成功。

### 3.3 ssh-deploy 完整流程（redeploy.sh 内部调用）
```bash
./deploy.sh prod ssh-deploy
```

此命令自动执行（方案 A：本地 native build，总计 ~4-5 分钟）：
1. 本地 `npx prisma generate && npm run build`（native 速度，~30s）
2. `docker build --platform linux/amd64`（只打包，不编译，~1min）
3. `docker save | gzip` 导出压缩（约 161MB）
4. `scp` 传输到 VPS
5. VPS `docker load` 加载镜像
6. `docker compose up -d` 重启服务 + 等待健康检查
7. `prisma migrate deploy` 执行数据库迁移
8. `node /app/prisma/seed-prod.cjs` 幂等同步种子数据（角色 / admin / 课程级别字典 / 优惠政策；已存在不覆盖）
9. `docker image prune -f` 自动清理 dangling 镜像（防止系统盘膨胀，详见 §4.7）

**加速原理**: Next.js standalone 产物是纯 JS，跨平台兼容。本地 Mac 用 native ARM 速度编译，Docker 只在 amd64 下安装 Prisma native binding + COPY 产物。避免了 QEMU 模拟编译（之前 ~25 分钟）。

### 3.4 手动分步部署
```bash
# 步骤 1: 本地 native build
npx prisma generate && npm run build

# 步骤 2: Docker 打包（只安装 linux runtime 依赖 + COPY 产物）
docker build --platform linux/amd64 -t ems-app:latest .

# 步骤 3: 导出镜像
docker save ems-app:latest | gzip > /tmp/ems-app-image.tar.gz

# 步骤 4: 传输到 VPS
scp /tmp/ems-app-image.tar.gz deploy@ems.ben-le.cn:/opt/ems/

# 步骤 5: VPS 加载镜像
ssh deploy@ems.ben-le.cn "gunzip -c /opt/ems/ems-app-image.tar.gz | docker load && rm /opt/ems/ems-app-image.tar.gz"

# 步骤 6: 传输配置文件
scp docker-compose.prod.yml deploy@ems.ben-le.cn:/opt/ems/
scp .env.production deploy@ems.ben-le.cn:/opt/ems/
scp Caddyfile deploy@ems.ben-le.cn:/opt/ems/

# 步骤 7: VPS 重启
ssh deploy@ems.ben-le.cn "cd /opt/ems && docker compose -f docker-compose.prod.yml --env-file .env.production --env-file .env.production.local up -d"

# 步骤 8: 数据库迁移
ssh deploy@ems.ben-le.cn "cd /opt/ems && docker compose -f docker-compose.prod.yml exec app-claude npx prisma migrate deploy"
```

### 3.5 首次部署额外步骤：种子数据
```bash
ssh deploy@ems.ben-le.cn "cd /opt/ems && docker compose -f docker-compose.prod.yml exec -e ADMIN_INITIAL_PASSWORD=你的强密码 app-claude npx tsx prisma/seed-prod.ts"
```

---

## 4. 运维命令

### 4.1 查看状态
```bash
ssh deploy@ems.ben-le.cn "cd /opt/ems && docker compose -f docker-compose.prod.yml --env-file .env.production --env-file .env.production.local ps"
```

### 4.2 查看日志
```bash
# 应用日志
ssh deploy@ems.ben-le.cn "docker logs -f app-claude --tail 100"

# 数据库日志
ssh deploy@ems.ben-le.cn "docker logs -f postgres-claude --tail 50"
```

### 4.3 重启单个服务
```bash
ssh deploy@ems.ben-le.cn "cd /opt/ems && docker compose -f docker-compose.prod.yml --env-file .env.production --env-file .env.production.local restart app-claude"
```

### 4.4 数据库备份
```bash
ssh deploy@ems.ben-le.cn "docker exec postgres-claude pg_dump -U ems_prod ems | gzip > /opt/ems/backups/ems-\$(date +%Y%m%d-%H%M%S).sql.gz"
```

### 4.5 数据库恢复
```bash
ssh deploy@ems.ben-le.cn "gunzip -c /opt/ems/backups/ems-YYYYMMDD-HHMMSS.sql.gz | docker exec -i postgres-claude psql -U ems_prod ems"
```

### 4.6 数据库重置（恢复到初始状态）

重置会：自动备份 → 清空全部数据 → 重新执行迁移 → 写入种子数据（角色 + admin）

```bash
# 一键重置（会交互确认 + 输入 admin 密码）
./deploy.sh prod db-reset
```

脚本内部执行流程：
1. 二次确认（输入 `YES`）
2. `pg_dump` 备份当前数据到 `/opt/ems/backups/`
3. `prisma migrate reset --force` 清空数据库并重新执行全部迁移
4. 输入 admin 初始密码
5. `seed-prod.ts` 写入 6 个角色 + admin 账号

手动执行（等价于上面的一键命令）：
```bash
# 1. 备份
ssh deploy@ems.ben-le.cn "docker exec postgres-claude pg_dump -U ems_prod ems | gzip > /opt/ems/backups/ems-before-reset-\$(date +%Y%m%d-%H%M%S).sql.gz"

# 2. 重置（清空+重新迁移）
ssh deploy@ems.ben-le.cn "cd /opt/ems && docker compose -f docker-compose.prod.yml exec app-claude npx prisma migrate reset --force"

# 3. 种子数据
ssh deploy@ems.ben-le.cn "cd /opt/ems && docker compose -f docker-compose.prod.yml exec -e ADMIN_INITIAL_PASSWORD=你的密码 app-claude npx tsx prisma/seed-prod.ts"
```

### 4.7 Docker 镜像清理（防止系统盘膨胀）★

**背景**：`./deploy.sh prod ssh-deploy` 每次执行 `docker load` 都会让上一版 `ems-app:latest` 失去 tag，变成 `<none>:<none>` dangling 镜像（约 1.7GB/次）。**长期不清会塞满 100GB 系统盘**——曾发生过 2026-05-06 飙到 95GB / 97% 占用、115 个 dangling 累计 96.92GB 的事故。

**自 2026-05-06 起，`ssh-deploy` 已自动在尾部执行清理**（详见 `deploy.sh:cmd_ssh_deploy` 步骤 9），无需手动维护。下面命令仅作为应急/排查手段。

#### 诊断：检查是否堆积
```bash
# 1. 查看系统盘
ssh deploy@ems.ben-le.cn "df -h /"

# 2. 一眼看穿镜像占用 —— 关注 RECLAIMABLE 列
ssh deploy@ems.ben-le.cn "docker system df"
# 健康状态: Images TOTAL=5 ACTIVE=4 RECLAIMABLE 接近 0
# 不健康:   Images TOTAL>=20 ACTIVE=4 RECLAIMABLE 数十 GB

# 3. 数 dangling 数量
ssh deploy@ems.ben-le.cn "docker images -f dangling=true -q | wc -l"
# 健康状态: 0；自动清理生效后每次部署完都应回到 0
```

#### 手动清理（一键，安全）
```bash
# 只删 dangling（无 tag、无引用），不动正在运行的镜像
ssh deploy@ems.ben-le.cn "docker image prune -f"
```
- **完全安全**：`prune -f` 拒绝删除任何被运行容器引用的镜像
- 实测一次性回收 88GB（115 个 dangling）
- 容器无中断，业务无感知

#### 深度清理（仅在自动清理失效时使用）
```bash
# 危险：会删 stopped 容器、未使用网络、所有未引用镜像、build 缓存
# 仅在确认无回滚需求时使用
ssh deploy@ems.ben-le.cn "docker system prune -a -f"
```

#### 排查路径（系统盘异常占用时按顺序执行）
```bash
df -h /                                                     # 整体
ssh deploy@ems.ben-le.cn "sudo du -sh /var/* 2>/dev/null"   # /var 通常最大
ssh deploy@ems.ben-le.cn "sudo du -sh /var/lib/* 2>/dev/null" # 定位到 containerd
ssh deploy@ems.ben-le.cn "docker system df"                 # 镜像占用一览
```

> 注：`/var/lib/containerd` 包含 docker 的实际镜像层（moby namespace），不是单独的 k8s/containerd 部署。它和 `/var/lib/docker` 是同一份数据的两个视角。

---

## 5. 自动运维

### 5.1 数据库自动备份
已配置 crontab，每天凌晨 3:00 自动执行：
- 脚本：`/opt/ems/scripts/backup.sh`
- 备份目录：`/opt/ems/backups/`
- 格式：`ems-YYYYMMDD-HHMMSS.sql.gz`
- 保留天数：7 天（超期自动清理）
- 日志：`/opt/ems/logs/backup.log`

```bash
# 手动触发备份
ssh deploy@ems.ben-le.cn "/opt/ems/scripts/backup.sh"

# 查看备份列表
ssh deploy@ems.ben-le.cn "ls -lh /opt/ems/backups/"

# 查看备份日志
ssh deploy@ems.ben-le.cn "cat /opt/ems/logs/backup.log"
```

### 5.2 健康监控 + 自动重启
已配置 crontab，每 5 分钟检查一次：
- 脚本：`/opt/ems/scripts/healthcheck.sh`
- 检测：`curl https://ems.ben-le.cn/api/health`
- 策略：连续 3 次失败（即 15 分钟无响应）自动重启 `app-claude`
- 日志：`/opt/ems/logs/healthcheck.log`

```bash
# 查看监控日志（仅失败时有记录，正常不写日志）
ssh deploy@ems.ben-le.cn "cat /opt/ems/logs/healthcheck.log"

# 查看当前 crontab
ssh deploy@ems.ben-le.cn "crontab -l"
```

---

## 6. 备案与域名切换记录（已完成 2026-04-25）

- 主域 `https://ems.ben-le.cn` Caddy + LE 证书自动签发
- CDN 子域 `https://cdn.ems.ben-le.cn` 七牛 + TrustAsia DV 证书
- 微信公众号业务/JS/网页授权域名 + 服务器配置 已全切换 HTTPS
- 微信小程序服务器域名 已切换
- 七牛 `QINIU_CDN_URL=https://cdn.ems.ben-le.cn`

---

## 7. 踩坑记录

| 问题 | 原因 | 解决 |
|------|------|------|
| 镜像平台不匹配 | Mac arm64 vs VPS amd64 | `docker build --platform linux/amd64` |
| cross-platform build 极慢（~25min） | QEMU 模拟 x86 编译 Next.js | 方案 A：本地 native build + Docker 只打包（~4min） |
| standalone 找不到 server.js | 多 lockfile 导致 outputFileTracingRoot 推断错误 | `next.config.ts` 设置 `outputFileTracingRoot: __dirname` |
| env 占位符覆盖真实值 | `.env.production` 写了非空占位符 | 密钥变量注释掉，只在 `.env.production.local` 赋值 |
| seed 找不到 bcryptjs | standalone 不追踪 seed 脚本依赖 | Dockerfile 额外 COPY bcryptjs |
| 域名被拦截 | 域名指向国内 IP 但未备案 | 备案后启用（已解决，2026-04-25） |
| 微信回调 URL 不支持非标端口 | 微信服务号只允许 80/443 | Caddy 反代 80 端口 → app:3000 |
| WECHAT_TOKEN 未传入容器 | docker-compose.prod.yml 遗漏 | 补充环境变量映射 |
| CSP 阻止七牛图片 | 302 重定向到 CDN 域名被 CSP 拦截 | 改为内容代理（/api/file 返回文件内容） |
| 系统盘静默膨胀至 97% | `docker load` 替换同名 tag 导致旧 `ems-app:latest` 不断变成 dangling，部署流程未清理 | `ssh-deploy` 末尾自动 `docker image prune -f`（2026-05-06 一次性回收 88GB，详见 §4.7） |
