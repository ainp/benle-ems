#!/bin/bash
set -euo pipefail

# ========================================
# EMS 部署脚本
# 用法: ./deploy.sh [dev|prod] {命令}
#
# 命令:
#   up         - 启动所有容器服务
#   down       - 停止所有容器服务
#   restart    - 重启服务
#   build      - 构建 Docker 镜像（仅 prod）
#   migrate    - 运行 Prisma 数据库迁移
#   seed       - 执行数据库种子数据
#   logs       - 查看服务日志
#   status     - 查看服务状态
#   deploy     - 完整部署（构建+启动+迁移）
#   ssh-deploy - 本地构建 → 传输镜像到 VPS → 远程重启（仅 prod）
# ========================================

# 颜色输出
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
NC='\033[0m'

log()  { echo -e "${GREEN}[EMS]${NC} $1"; }
warn() { echo -e "${YELLOW}[警告]${NC} $1"; }
err()  { echo -e "${RED}[错误]${NC} $1"; exit 1; }
info() { echo -e "${CYAN}[信息]${NC} $1"; }

# 解析环境参数
ENV="${1:-}"
CMD="${2:-}"
SKIP_SEED=0
for arg in "$@"; do
  [[ "$arg" == "--skip-seed" ]] && SKIP_SEED=1
done

if [[ -z "$ENV" || -z "$CMD" ]]; then
  echo -e "${CYAN}用法:${NC} $0 [dev|prod] {up|down|restart|build|migrate|seed|set-ems-app-password|logs|status|deploy|ssh-deploy|compose-only|db-reset|rehost-files|encrypt|decrypt|tunnel-check} [--skip-seed]"
  echo ""
  echo "  环境:"
  echo "    dev   - 本地开发环境（app + postgres + meilisearch + tunnel）"
  echo "    prod  - 生产环境（全套服务）"
  echo ""
  echo "  命令:"
  echo "    up         - 启动所有容器服务"
  echo "    down       - 停止所有容器服务"
  echo "    restart    - 重启服务"
  echo "    build      - 构建 Docker 镜像（仅 prod）"
  echo "    migrate    - 运行 Prisma 数据库迁移"
  echo "    seed       - 执行数据库种子数据"
  echo "    set-ems-app-password - 同步 ems_app role LOGIN 密码（幂等；migrate/reset 后自动调用）"
  echo "    logs       - 查看服务日志"
  echo "    status     - 查看服务状态"
  echo "    deploy     - 完整部署（构建+启动+迁移）"
  echo "    ssh-deploy - 本地构建 → 传输镜像到 VPS → 远程重启（仅 prod）"
  echo "    compose-only - 仅传 compose+重启+健康门禁，不 build/不传镜像（仅 prod；改 TZ/资源/env 等配置用，本次无代码改动）"
  echo "    db-reset   - 重置数据库到初始状态（清空数据+重新迁移+种子）"
  echo "    encrypt      - sops 加密 .env.\$ENV.local → .env.\$ENV.local.enc（提交 Git 用）"
  echo "    decrypt      - sops 解密 .env.\$ENV.local.enc → .env.\$ENV.local（首次 onboard 用）"
  echo "    tunnel-check - 检查 Cloudflare Tunnel 健康（仅 dev）"
  exit 0
fi

# 根据环境设置 Compose 文件和 env 文件
case "$ENV" in
  dev)
    COMPOSE_FILE="docker-compose.dev.yml"
    ENV_FILE=".env.development"
    ENV_LOCAL=".env.development.local"
    ;;
  prod)
    COMPOSE_FILE="docker-compose.prod.yml"
    ENV_FILE=".env.production"
    ENV_LOCAL=".env.production.local"
    ;;
  *)
    err "未知环境: ${ENV}（仅支持 dev 或 prod）"
    ;;
esac

# VPS 远程部署配置
# 默认走域名（ems.ben-le.cn → 42.193.173.31）；如需指定 IP 设 VPS_HOST=42.193.173.31
VPS_HOST="${VPS_HOST:-ems.ben-le.cn}"
VPS_USER="${VPS_USER:-deploy}"
VPS_PORT="${VPS_PORT:-22}"
VPS_EMS_DIR="/opt/ems"
IMAGE_NAME="ems-app:latest"

# 检查环境变量文件
check_env() {
  if [ ! -f "$ENV_FILE" ]; then
    err "环境变量文件 $ENV_FILE 不存在"
  fi
  # 优先加载 .local 覆盖文件（含真实密钥）
  if [ -f "$ENV_LOCAL" ]; then
    info "检测到 ${ENV_LOCAL}，将合并加载"
  fi
}

# 在 host 上 source env 文件到 shell（给本地 npx prisma generate / npm run build 用）
# 必要性：prisma CLI 不会自动加载 dotenv；next build 会但只读 .env.{NODE_ENV}{,.local}，
#   M2.6 阶段 7 起 schema.prisma 的 directUrl = env("DIRECT_URL") 必须有值才能解析，
#   否则本地构建/prisma generate 在缺 DIRECT_URL 时 throw。
load_env_for_local_build() {
  if [ -f "$ENV_FILE" ]; then
    set -a
    # shellcheck disable=SC1090
    . "$ENV_FILE"
    set +a
  fi
  if [ -f "$ENV_LOCAL" ]; then
    set -a
    # shellcheck disable=SC1090
    . "$ENV_LOCAL"
    set +a
  fi
  # 兜底：本地 build 时若 .env 文件缺某字段（runtime 由 compose 注入），用占位让 zod 启动期校验通过
  # 占位 URL 通过 zod url() 校验但不连真实 DB；build/generate 都不需要连接，runtime 由 compose 覆盖
  export DATABASE_URL="${DATABASE_URL:-postgresql://placeholder:placeholder@localhost:5432/placeholder?schema=public}"
  export DIRECT_URL="${DIRECT_URL:-postgresql://placeholder:placeholder@localhost:5432/placeholder?schema=public}"
  export EMS_APP_DB_PASSWORD="${EMS_APP_DB_PASSWORD:-build_time_placeholder}"
  # env.ts PROD_REQUIRED_KEYS：host build 时 NODE_ENV=production 触发强校验，runtime 这些值由 compose 注入
  export REDIS_URL="${REDIS_URL:-redis://placeholder@localhost:6379}"
  export QINIU_ACCESS_KEY="${QINIU_ACCESS_KEY:-build_placeholder}"
  export QINIU_SECRET_KEY="${QINIU_SECRET_KEY:-build_placeholder}"
  export QINIU_BUCKET="${QINIU_BUCKET:-build_placeholder}"
  export QINIU_CDN_URL="${QINIU_CDN_URL:-https://placeholder.example.com}"
  export WECHAT_PAY_MCH_ID="${WECHAT_PAY_MCH_ID:-build_placeholder}"
  export WECHAT_PAY_API_KEY_V3="${WECHAT_PAY_API_KEY_V3:-build_placeholder}"
  export WECHAT_PAY_SERIAL_NO="${WECHAT_PAY_SERIAL_NO:-build_placeholder}"
  export WECHAT_PAY_NOTIFY_URL="${WECHAT_PAY_NOTIFY_URL:-https://placeholder.example.com/notify}"
  export ALIPAY_APP_ID="${ALIPAY_APP_ID:-build_placeholder}"
  export ALIPAY_PRIVATE_KEY="${ALIPAY_PRIVATE_KEY:-build_placeholder}"
  export ALIPAY_PUBLIC_KEY="${ALIPAY_PUBLIC_KEY:-build_placeholder}"
  export WECHAT_APP_ID="${WECHAT_APP_ID:-build_placeholder}"
  export WECHAT_APP_SECRET="${WECHAT_APP_SECRET:-build_placeholder}"
  export WECHAT_MINI_APP_ID="${WECHAT_MINI_APP_ID:-build_placeholder}"
  export WECHAT_MINI_APP_SECRET="${WECHAT_MINI_APP_SECRET:-build_placeholder}"
}

# 构建 docker compose 命令（使用数组避免 eval 注入风险）
compose() {
  local -a cmd=(docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE")
  # 如果存在 .local 文件，追加加载（后加载的覆盖前面的）
  if [ -f "$ENV_LOCAL" ]; then
    cmd+=(--env-file "$ENV_LOCAL")
  fi
  "${cmd[@]}" "$@"
}

cmd_up() {
  check_env
  log "[$ENV] 启动所有服务..."
  compose up -d
  log "所有服务已启动"
  cmd_status
}

cmd_down() {
  log "[$ENV] 停止所有服务..."
  compose down
  log "所有服务已停止"
}

cmd_restart() {
  log "[$ENV] 重启服务..."
  compose restart app-claude
  log "服务已重启"
}

cmd_build() {
  if [ "$ENV" = "dev" ]; then
    warn "开发环境无需构建（使用 node:20-alpine 直接运行）"
    return
  fi
  log "[prod] 本地 native build..."
  load_env_for_local_build
  npx prisma generate
  npm run build
  log "[prod] 打包 Docker 镜像 (linux/amd64)..."
  docker build --platform linux/amd64 -t "$IMAGE_NAME" .
  local size
  size=$(docker image inspect "$IMAGE_NAME" --format='{{.Size}}' | awk '{printf "%.0fMB", $1/1024/1024}')
  log "构建完成: ${IMAGE_NAME} (${size})"
}

cmd_migrate() {
  check_env
  log "[$ENV] 运行数据库迁移..."
  compose exec app-claude node /app/node_modules/prisma/build/index.js migrate deploy
  log "迁移完成"
  # M2.6 阶段 7：migration 完成后幂等同步 ems_app role 的 LOGIN 密码（密码不进 Git）
  cmd_set_ems_app_password
}

# M2.6 阶段 7（lessons #209 根治）：幂等设置 ems_app role 的 LOGIN 密码
# 密码独立于 migration 文件（避免 Git 泄露），由 EMS_APP_DB_PASSWORD env 驱动 psql ALTER ROLE PASSWORD
# 调用点：cmd_migrate（dev+prod 部署后）、cmd_ssh_deploy（prod 远程 migrate 后）、cmd_db_reset（dev+prod reset 后）
cmd_set_ems_app_password() {
  # 加载 env（.env.$ENV.local 覆盖模板）以拿到 EMS_APP_DB_PASSWORD + POSTGRES_USER/DB
  # shellcheck disable=SC1090
  set -a
  [ -f "$ENV_FILE" ] && . "$ENV_FILE"
  [ -f "$ENV_LOCAL" ] && . "$ENV_LOCAL"
  set +a

  if [ -z "${EMS_APP_DB_PASSWORD:-}" ]; then
    err "EMS_APP_DB_PASSWORD 未设置（应在 $ENV_LOCAL 或 $ENV_FILE 配置）"
  fi
  if [ -z "${POSTGRES_USER:-}" ] || [ -z "${POSTGRES_DB:-}" ]; then
    err "POSTGRES_USER/POSTGRES_DB 未设置"
  fi

  log "[$ENV] 同步 ems_app role LOGIN 密码（幂等）..."
  if [ "$ENV" = "prod" ]; then
    # 远端在 VPS 上加载 .env.production.local 拿真值，密码不经本地 shell（不进 ps/历史）
    # 注意：ALTER ROLE...PASSWORD 默认不记录到 PG log（除非 log_statement=all/mod）
    ssh_cmd "cd ${VPS_EMS_DIR} && set -a && . .env.production.local && set +a && \
      docker exec -i -e PGPASSWORD=\"\$POSTGRES_PASSWORD\" postgres-claude \
        psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -v ON_ERROR_STOP=1 \
        -c \"ALTER ROLE ems_app PASSWORD '\$EMS_APP_DB_PASSWORD'\"" \
      || err "ems_app 密码设置失败"
  else
    # dev 本地容器
    compose exec -T -e PGPASSWORD="$POSTGRES_PASSWORD" postgres-claude \
      psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 \
      -c "ALTER ROLE ems_app PASSWORD '$EMS_APP_DB_PASSWORD'" \
      || err "ems_app 密码设置失败"
  fi
  log "✅ ems_app 密码已同步"
}

cmd_seed() {
  check_env
  # ⚠️ package.json 的 prisma.seed 指向 tsx prisma/seed.ts（dev seed，含 60+ 学生/100+ 订单等测试数据），
  #   所以 npx prisma db seed 在 prod 跑会灌测试数据进 prod（lessons #212）。
  #   修复：按 ENV 分叉——prod 直接 node /app/prisma/seed-prod.cjs（HQ/role/admin/字典/优惠政策，幂等）。
  #   prod 分支顺手 docker cp 本地最新 seed-prod.cjs 进容器，避免「seed 改动没生效」的同款陷阱。
  if [ "$ENV" = "prod" ]; then
    log "[$ENV] 同步本地最新 seed-prod.cjs 到容器（/tmp 中转避开 /opt/ems/prisma 不存在的目录依赖）..."
    scp -P "$VPS_PORT" prisma/seed-prod.cjs "${VPS_USER}@${VPS_HOST}:/tmp/seed-prod.cjs" >/dev/null
    ssh_cmd "docker cp /tmp/seed-prod.cjs app-claude:/app/prisma/seed-prod.cjs && rm -f /tmp/seed-prod.cjs" >/dev/null
    # seed-prod.cjs 现在 require('./seed-data/index.cjs')，依赖整个目录必须随附（Codex stop-time review）。
    # 否则热同步只推了新版 cjs，旧/缺失的 seed-data 会让 require 报 MODULE_NOT_FOUND 或拿到陈旧数据。
    # rm -rf 再 cp：避免 docker cp 目录合并/嵌套（/app/prisma/seed-data/seed-data）的歧义，始终覆盖为本地最新。
    # scp 前先清 /tmp/seed-data：上一轮失败可能残留它，scp -r 进已存在目录会嵌套 /tmp/seed-data/seed-data
    #   并保留旧文件 → docker cp 推回陈旧 index.cjs（Codex stop-time review：重试用旧目录风险）。
    if [ -d "prisma/seed-data" ]; then
      log "[$ENV] 同步 seed-data/ 目录到容器（seed-prod.cjs 依赖）..."
      ssh_cmd "rm -rf /tmp/seed-data" >/dev/null
      scp -P "$VPS_PORT" -r prisma/seed-data "${VPS_USER}@${VPS_HOST}:/tmp/seed-data" >/dev/null
      # cp 与清理拆两次 ssh：cp 那条独立承载退出码，docker cp 失败 → set -e 中止部署，不被尾部
      #   `; rm -rf` 的成功码吞掉（Codex 第四轮：同步失败被清理命令吞掉）。
      ssh_cmd "docker exec -u root app-claude rm -rf /app/prisma/seed-data && docker cp /tmp/seed-data app-claude:/app/prisma/seed-data" >/dev/null
      ssh_cmd "rm -rf /tmp/seed-data" >/dev/null || true   # /tmp 清理仅卫生，失败不阻断；下轮 scp 前预清亦兜底
    fi
    log "[$ENV] 执行种子数据（node seed-prod.cjs，绕开 prisma db seed dev 入口）..."
    remote_compose "exec app-claude node /app/prisma/seed-prod.cjs"
  else
    log "[$ENV] 执行种子数据（npx prisma db seed → tsx prisma/seed.ts）..."
    compose exec app-claude npx prisma db seed
  fi
  log "种子数据执行完成"
}

cmd_logs() {
  if [ "$ENV" = "prod" ]; then
    compose logs -f app-claude
  else
    compose logs -f
  fi
}

cmd_status() {
  compose ps
}

cmd_deploy() {
  check_env
  if [ "$ENV" = "dev" ]; then
    log "[dev] 启动开发环境..."
    cmd_up
    echo ""
    log "等待应用就绪..."
    local retries=0
    while [ $retries -lt 60 ]; do
      if compose exec app-claude wget --no-verbose --spider http://localhost:3000 2>/dev/null; then
        log "应用已就绪"
        break
      fi
      retries=$((retries + 1))
      sleep 3
    done
    if [ $retries -ge 60 ]; then
      warn "应用启动超时（首次 npm install 可能较慢），请检查日志: ./deploy.sh dev logs"
    fi
    echo ""
    info "所有服务已就绪！"
    info "  迁移: ./deploy.sh dev migrate"
    info "  种子: ./deploy.sh dev seed"
    info ""
    info "访问地址: https://ems-dev-claude.ben-le.net"
    return
  fi

  log "[prod] 开始完整部署..."
  cmd_build
  cmd_up
  # 等待 app-claude 健康检查通过
  log "等待应用就绪..."
  local retries=0
  while [ $retries -lt 30 ]; do
    if compose exec app-claude wget --no-verbose --spider http://localhost:3000/api/health 2>/dev/null; then
      log "应用已就绪"
      break
    fi
    retries=$((retries + 1))
    sleep 2
  done
  if [ $retries -ge 30 ]; then
    warn "应用启动超时，请检查日志: ./deploy.sh prod logs"
  fi
  cmd_migrate
  log "部署完成！"
  info "访问地址: https://ems.ben-le.cn"
}

# SSH 工具函数
ssh_cmd() {
  ssh -p "$VPS_PORT" "${VPS_USER}@${VPS_HOST}" "$@"
}

# ───────────────────────────────────────────────────────────────────
# 复合健康门禁（ssh-deploy 与 compose-only 共用，避免门禁逻辑两份漂移）
# 等 /api/health 200 + 容器内 prisma 真实查 DB + 30s 日志无 Authentication failed
# /api/health 不查 DB（lessons #79），200 只证明 Next.js HTTP 在跑，必须复合证据才能证 ems_app 业务连接生效
# ───────────────────────────────────────────────────────────────────
_verify_app_db_health() {
  log "等待 app HTTP 就绪..."
  local r=0
  while [ $r -lt 60 ]; do
    if ssh_cmd "wget -q --spider http://127.0.0.1:21300/api/health" 2>/dev/null; then
      log "  ✅ /api/health 200（HTTP 通路就绪，但尚未证明 DB 连接）"
      break
    fi
    r=$((r + 1))
    sleep 2
  done
  if [ $r -ge 60 ]; then
    err "app HTTP 启动超时（120s）"
  fi

  # 容器内 prisma probe 函数（同步用法：调用 + 判定 PROBE_OK 标记）
  local probe_cmd='docker exec app-claude node -e "const{PrismaClient}=require(\"@prisma/client\");const p=new PrismaClient();p.\$queryRaw\`SELECT 1 AS ok\`.then(r=>{console.log(\"PROBE_OK:\"+JSON.stringify(r));process.exit(0)}).catch(e=>{console.error(\"PROBE_FAIL:\"+e.message.split(\"\\n\")[0]);process.exit(1)})"'

  log "门禁 1/2：容器内 prisma 真实查 DB（证明 ems_app 业务连接生效）..."
  # ⚠️ bash set -e 坑：`local x; x=$(cmd)` 两行写法，第二行赋值语句的退出码 = cmd 退出码
  #   PROBE_FAIL 时 cmd 退出码 1 → 触发 set -e 让脚本提前 exit，丢失下方 err 分支的详细消息
  #   修复：`|| true` 兜底让赋值始终成功，由 grep 判定决定走 err 分支
  local probe_out
  probe_out=$(ssh_cmd "$probe_cmd" 2>&1 || true)
  if echo "$probe_out" | grep -q "^PROBE_OK:"; then
    log "  ✅ 首次 prisma raw query 成功 → ems_app 业务连接已生效"
  else
    err "ems_app 业务连接探测失败：$probe_out\n  排查：./deploy.sh prod set-ems-app-password 重设密码后 docker compose restart app-claude"
  fi

  # M2.6 阶段 7 — 门禁 2 设计要点（Codex stop-time 第四轮拦截）：
  # ① 首次 PROBE_OK 后立刻在 VPS 本机抓 RFC3339 时间戳，作为日志窗口起点
  #   ——避免 `--since 35s` 这种相对时间窗在健康路径上回溯到 restart 完到首次 PROBE 之间
  #   的瞬时 BullMQ 冷启动连接错（如 prisma 连接池首次初始化 race），false positive 误 fail 部署
  # ② sleep 30s 让 BullMQ outbox-worker(every 5s) 至少跑 6 次 tick，覆盖异步路径
  # ③ 双兜底：日志窗口必须 0 Authentication failed + 第二次 PROBE 仍 PROBE_OK
  #   日志门禁防 BullMQ 异步路径失败（HTTP/PROBE 看不到）；二次 PROBE 防连接池失稳
  local probe_done_at
  probe_done_at=$(ssh_cmd "date -u -Iseconds")
  log "门禁 2/2：等 30s 后二次探测 + 检查 BullMQ 异步路径日志（窗口起点 ${probe_done_at}）..."
  sleep 30
  # 二次 PROBE：直接证连接池稳定（不依赖日志 grep）— `|| true` 防 set -e 提前退出
  probe_out=$(ssh_cmd "$probe_cmd" 2>&1 || true)
  if ! echo "$probe_out" | grep -q "^PROBE_OK:"; then
    err "二次 prisma 探测失败（30s 后连接池失稳）：$probe_out"
  fi
  # ⚠️ bash set -e 坑（Codex 第五轮拦截）：
  #   `grep -c pattern` 在 0 匹配（健康路径）时退出码 1 → 远端 pipeline 退出码 1 → ssh 退出码 1
  #   `local x; x=$(...)` 两行写法，赋值语句继承命令退出码 → set -e 触发让脚本提前 exit，
  #   根本走不到 if [ "$x" -gt 0 ] 判定，"0 个 Authentication failed" 的成功路径被误终止
  #   修复：`|| true` 兜底，让赋值始终成功；by 判定 $auth_fail_cnt 数值决定走 err 分支
  local auth_fail_cnt
  auth_fail_cnt=$(ssh_cmd "docker logs app-claude --since '$probe_done_at' 2>&1 | grep -c 'Authentication failed against database' || true")
  if [ "${auth_fail_cnt:-0}" -gt 0 ]; then
    err "PROBE 通过后 30s 内仍有 ${auth_fail_cnt} 次 Authentication failed → ems_app 异步连接不稳\n  诊断：ssh deploy@${VPS_HOST} 'docker exec app-claude printenv EMS_APP_DB_PASSWORD | md5sum | cut -c1-12' 与 .env.production.local 对比"
  fi
  log "  ✅ 二次 PROBE + 30s 日志窗口（since=${probe_done_at}）全清白 → ems_app 业务连接稳定"
}

cmd_ssh_deploy() {
  if [ "$ENV" != "prod" ]; then
    err "ssh-deploy 仅支持 prod 环境"
  fi
  check_env

  # 1a. 本地 native build —— 在独立 git worktree 内进行（lessons #306 方案 B）
  # 为何隔离：dev 容器用 `- .:/app` 挂载整个工作区，host 的 .next 即 dev 容器的 .next。
  #   若直接在主工作区 `npm run build`，会清空重建 .next（standalone static 被洗掉）→
  #   正在跑的 dev server 静态 chunk 全 404 → dev 前端整体白屏。改在隔离 worktree build，
  #   产物 .next 落在 worktree，主工作区 .next 全程不被触碰。
  # 语义不变：worktree checkout HEAD 后 rsync 叠加当前工作区未提交改动 + untracked 新文件，
  #   故部署内容仍 = 当前工作区状态（无需先 commit）。
  log "[ssh-deploy] 步骤 1/6: 隔离 worktree 本地 build（不污染 dev 工作区 .next）..."
  load_env_for_local_build  # M2.6 阶段 7：给 prisma generate / next build 注入 DIRECT_URL 等 env（导出到环境，worktree 子 shell 继承）
  local repo_root wt
  repo_root="$(pwd)"
  wt="$(cd "$repo_root/.." && pwd)/.ems-deploy-build"
  # 预清理上一次残留（构建失败退出时可能留下；worktree remove 失败再 rm 兜底）
  git worktree remove --force "$wt" 2>/dev/null || true
  rm -rf "$wt"
  git worktree add --detach --force "$wt" HEAD >/dev/null
  # 叠加当前工作区状态（含未提交 tracked 改动 + untracked 新文件，如 src/lib/* 新文件）；
  # 排除 .git（worktree 的 .git 指针文件不可覆盖）、重型/产物目录、明文密钥与证书
  rsync -a --delete \
    --exclude='.git' --exclude='node_modules' --exclude='.next' \
    --exclude='.env*.local' --exclude='certs' \
    "$repo_root/" "$wt/"
  # 复用主仓 node_modules（symlink）：避免在 worktree 重装；dev 容器用独立 named volume(app_node_modules)，
  # 不受 host node_modules / prisma generate 影响
  ln -sfn "$repo_root/node_modules" "$wt/node_modules"
  ( cd "$wt" && npx prisma generate && npm run build )
  local after_build_id
  after_build_id=$(cat "$wt/.next/BUILD_ID" 2>/dev/null || echo "none")
  if [ "$after_build_id" = "none" ]; then
    git worktree remove --force "$wt" 2>/dev/null || true; rm -rf "$wt"
    err "build 未产出 .next/BUILD_ID → npm run build 失败"
  fi
  log "本地 build 完成（BUILD_ID: ${after_build_id}，隔离目录 ${wt}）"

  # 1b. Docker 只做打包（context = worktree，COPY worktree 的 .next/standalone|static；主工作区零影响）
  log "[ssh-deploy] 步骤 2/6: 打包 Docker 镜像 (linux/amd64)..."
  docker build --platform linux/amd64 -t "$IMAGE_NAME" "$wt"
  log "镜像打包完成"
  # 产物已进镜像，清理隔离 worktree（dev 工作区 .next 全程未被触碰）
  git worktree remove --force "$wt" 2>/dev/null || true
  rm -rf "$wt"

  # 3. 导出镜像为 tar（不压缩，让 rsync 块级 delta 工作；上一版 tar 保留在 VPS 作 basis）
  log "[ssh-deploy] 步骤 3/6: 导出镜像..."
  local tmp_file="/tmp/ems-app-image.tar"
  docker save "$IMAGE_NAME" -o "$tmp_file"
  local size
  size=$(du -h "$tmp_file" | cut -f1)
  log "镜像已导出: ${size}"

  # 4. rsync 增量传输（保留 VPS 旧 tar 作 basis，相同 layer 字节免传，--compress 边传边 zlib 压缩）
  # macOS openrsync 不认部分 GNU rsync 选项时仅打印 usage 但 exit 0，set -e 抓不到 → 显式 verify
  log "[ssh-deploy] 步骤 4/6: 传输镜像到 VPS (${VPS_HOST})..."
  local local_size remote_size
  local_size=$(stat -f%z "$tmp_file" 2>/dev/null || stat -c%s "$tmp_file")
  rsync -e "ssh -p $VPS_PORT" --inplace --partial --compress --progress \
    "$tmp_file" "${VPS_USER}@${VPS_HOST}:${VPS_EMS_DIR}/ems-app-image.tar" || err "rsync 失败"
  remote_size=$(ssh_cmd "stat -c%s ${VPS_EMS_DIR}/ems-app-image.tar 2>/dev/null || echo 0")
  if [ "$local_size" != "$remote_size" ]; then
    err "rsync 传输不完整: 本地 ${local_size} 字节 / 远端 ${remote_size} 字节（openrsync 兼容性问题？建议 brew install rsync 装 GNU 版）"
  fi
  rm -f "$tmp_file"
  log "镜像传输完成（${remote_size} 字节）"

  # 5. VPS 加载镜像（保留 .tar 文件以作下次 rsync basis；docker load 自带 dedup 不会重复加载层）
  log "[ssh-deploy] 步骤 5/6: VPS 加载镜像..."
  ssh_cmd "docker load -i ${VPS_EMS_DIR}/ems-app-image.tar"
  log "镜像加载完成"

  # 6. 传输 compose（仅模板）+ 校验 VPS .env.production.local 存在 → 重启
  # ⚠️ 关键：永不 scp .env.production.local（lessons #168 根因）
  #   prod 真值一次性人工 ssh 上去设置；本地修改 .local 不会自动同步
  log "[ssh-deploy] 步骤 6/6: 重启服务..."
  scp -P "$VPS_PORT" "$COMPOSE_FILE" "${VPS_USER}@${VPS_HOST}:${VPS_EMS_DIR}/docker-compose.prod.yml"
  scp -P "$VPS_PORT" "$ENV_FILE" "${VPS_USER}@${VPS_HOST}:${VPS_EMS_DIR}/.env.production"

  # 校验 VPS 上 .env.production.local 存在且非空、权限 600
  local remote_local_check
  remote_local_check=$(ssh_cmd "if [ -s ${VPS_EMS_DIR}/.env.production.local ]; then perm=\$(stat -c '%a' ${VPS_EMS_DIR}/.env.production.local 2>/dev/null); echo \"OK \$perm\"; else echo MISSING; fi")
  case "$remote_local_check" in
    OK\ 600)
      log "VPS .env.production.local 检查通过（chmod 600）"
      ;;
    OK\ *)
      warn "VPS .env.production.local 权限非 600（${remote_local_check#OK }），建议 ssh 后 chmod 600"
      ;;
    MISSING|*)
      err "VPS ${VPS_EMS_DIR}/.env.production.local 不存在或为空。\n  首次部署请人工执行：\n    scp .env.production.local ${VPS_USER}@${VPS_HOST}:${VPS_EMS_DIR}/.env.production.local\n    ssh ${VPS_USER}@${VPS_HOST} 'chmod 600 ${VPS_EMS_DIR}/.env.production.local'"
      ;;
  esac

  ssh_cmd "cd ${VPS_EMS_DIR} && docker compose -f docker-compose.prod.yml --env-file .env.production --env-file .env.production.local up -d"
  log "服务已重启"

  # 等待健康检查（短间隔轮询，缩短启动等待）
  log "等待应用就绪..."
  local retries=0
  while [ $retries -lt 90 ]; do
    if ssh_cmd "wget -q --spider http://127.0.0.1:21300/api/health" 2>/dev/null; then
      log "应用已就绪 ✅"
      break
    fi
    retries=$((retries + 1))
    sleep 1
  done
  if [ $retries -ge 90 ]; then
    warn "应用启动超时，请检查日志: ssh ${VPS_USER}@${VPS_HOST} 'cd ${VPS_EMS_DIR} && docker compose logs -f app-claude'"
    return
  fi

  # 运行迁移（standalone 镜像无 .bin 软链，直接 node 调 prisma 入口）
  log "运行数据库迁移..."
  ssh_cmd "cd ${VPS_EMS_DIR} && docker compose -f docker-compose.prod.yml exec app-claude node /app/node_modules/prisma/build/index.js migrate deploy"
  log "迁移完成"

  # M2.6 阶段 7：migration 后幂等同步 ems_app 密码（lessons #209 根治）
  # 顺序陷阱：app-claude 在 compose up 阶段已经启动，那时 ems_app 还没 LOGIN/没密码 → prisma 用旧/坏 credentials
  #   缓存连接 → BullMQ jobs 持续 Authentication failed。set-ems-app-password 后必须 restart app-claude
  #   让 prisma 用新密码重连。
  cmd_set_ems_app_password
  log "重启 app-claude 让 prisma 用新 ems_app 密码重连（避免旧 credentials 缓存）..."
  remote_compose "restart app-claude"  # 带 --env-file，避免 compose 解析时变量未插值的 warning

  # M2.6 阶段 7 复合健康门禁（ssh-deploy 与 compose-only 共用，逻辑见 _verify_app_db_health）
  _verify_app_db_health

  # 幂等同步种子数据（角色 + admin 已存在则跳过 + 课程级别字典 + 优惠政策）
  if [ "$SKIP_SEED" -eq 1 ]; then
    info "跳过种子同步（--skip-seed）"
  else
    log "同步种子数据（幂等）..."
    ssh_cmd "cd ${VPS_EMS_DIR} && docker compose -f docker-compose.prod.yml exec app-claude node /app/prisma/seed-prod.cjs"
    log "种子同步完成"
  fi

  # 清理旧版 dangling 镜像（每次 docker load 都会让上一版 ems-app:latest 失去 tag，
  # 长期不清会塞满系统盘——曾经堆到 91GB / 97% 触发告警）
  log "清理 dangling 镜像..."
  ssh_cmd "docker image prune -f" || warn "dangling 清理失败（不影响部署，可手动 ssh 后 docker image prune -f）"

  echo ""
  log "🎉 部署完成！"
  info "访问地址: https://ems.ben-le.cn"
}

# 仅更新 compose 配置（TZ/资源/环境变量等）并重启，不重新 build/传镜像 —— 比 ssh-deploy 快得多。
# 适用：改了 docker-compose.prod.yml 后让 prod 生效，且本次【无代码/schema 变更】。
# 若同时改了代码或新增 migration，请用 ssh-deploy（它含 build + 镜像传输 + migrate）。
# 不做：本地 build、镜像打包/传输/load、prisma migrate、种子同步、dangling 清理（都不涉及）。
cmd_compose_only() {
  if [ "$ENV" != "prod" ]; then
    err "compose-only 仅支持 prod 环境（dev 直接 ./deploy.sh dev up 即可，无需 ssh）"
  fi
  check_env

  log "[compose-only] 1/3: 传输 compose + .env.production 模板（永不传 .env.production.local，lessons #168）..."
  scp -P "$VPS_PORT" "$COMPOSE_FILE" "${VPS_USER}@${VPS_HOST}:${VPS_EMS_DIR}/docker-compose.prod.yml"
  scp -P "$VPS_PORT" "$ENV_FILE" "${VPS_USER}@${VPS_HOST}:${VPS_EMS_DIR}/.env.production"

  # 校验 VPS 上 .env.production.local 存在且非空、权限 600（与 ssh-deploy 同一道关）
  local remote_local_check
  remote_local_check=$(ssh_cmd "if [ -s ${VPS_EMS_DIR}/.env.production.local ]; then perm=\$(stat -c '%a' ${VPS_EMS_DIR}/.env.production.local 2>/dev/null); echo \"OK \$perm\"; else echo MISSING; fi")
  case "$remote_local_check" in
    OK\ 600) log "VPS .env.production.local 检查通过（chmod 600）" ;;
    OK\ *)   warn "VPS .env.production.local 权限非 600（${remote_local_check#OK }），建议 ssh 后 chmod 600" ;;
    MISSING|*) err "VPS ${VPS_EMS_DIR}/.env.production.local 不存在或为空 → 请先用 ssh-deploy 完整部署一次" ;;
  esac

  log "[compose-only] 2/3: docker compose up -d（仅重建配置变更的容器，复用现有镜像）..."
  ssh_cmd "cd ${VPS_EMS_DIR} && docker compose -f docker-compose.prod.yml --env-file .env.production --env-file .env.production.local up -d"

  # 配置变更可能重建 app/postgres：postgres 重建后 ems_app role 在 volume 不丢，
  # 但幂等同步密码兜底（若 EMS_APP_DB_PASSWORD 轮换过）+ restart 让 prisma 用新密码重连，避免旧 credentials 缓存。
  log "[compose-only] 3/3: 幂等同步 ems_app 密码 + restart app-claude + 复合健康门禁..."
  cmd_set_ems_app_password
  remote_compose "restart app-claude"  # 带 --env-file，避免 compose 解析时变量未插值的 warning

  _verify_app_db_health

  echo ""
  log "🎉 compose-only 更新完成（未重新 build，镜像不变）！"
  info "访问地址: https://ems.ben-le.cn"
}

# 远程 compose 命令（在 VPS 上执行 docker compose）
remote_compose() {
  ssh_cmd "cd ${VPS_EMS_DIR} && docker compose -f docker-compose.prod.yml --env-file .env.production --env-file .env.production.local $*"
}

cmd_db_reset() {
  check_env

  if [ "$ENV" = "prod" ]; then
    echo ""
    warn "⚠️  即将重置生产环境！将清空 DB / 七牛 / Meili / Redis 全部数据！"
    warn "操作清单:"
    warn "  1/7 备份当前 DB → /opt/ems/backups/"
    warn "  2/7 dry-run 七牛 bucket 列对象数"
    warn "  3/7 prisma migrate reset（删全表+重跑迁移）"
    warn "  4/7 qiniu wipe（输入 WIPE-QINIU 二次确认）"
    warn "  5/7 Meili 删全部索引"
    warn "  6/7 Redis FLUSHDB（清 BullMQ 队列+repeat scheduler）"
    warn "  7/7 同步本地最新 seed 到容器 + 写入种子（HQ/角色/admin/课程级别/优惠政策）"
    echo ""
    read -rp "确认重置生产？输入 YES 继续: " confirm
    if [ "$confirm" != "YES" ]; then
      log "已取消"
      return
    fi

    # ===== 步骤 1/7: 备份 DB =====
    log "[1/7] 备份当前数据库..."
    local backup_file="ems-before-reset-$(date +%Y%m%d-%H%M%S).sql.gz"
    ssh_cmd "docker exec postgres-claude pg_dump -U \$(docker exec postgres-claude printenv POSTGRES_USER) ems | gzip > ${VPS_EMS_DIR}/backups/${backup_file}"
    local backup_size
    backup_size=$(ssh_cmd "du -h ${VPS_EMS_DIR}/backups/${backup_file} | cut -f1")
    log "备份已保存: ${VPS_EMS_DIR}/backups/${backup_file} (${backup_size})"

    # ===== 步骤 2/7: 七牛 dry-run =====
    log "[2/7] 七牛 bucket 对象数 dry-run..."
    if [ ! -f scripts/wipe-qiniu-bucket.mjs ]; then
      err "缺 scripts/wipe-qiniu-bucket.mjs"
    fi
    # 从 .env.production.local 读 QINIU_* 环境变量给本地脚本（VPS 上的 env 同步）
    if ! grep -q "^QINIU_ACCESS_KEY=" "$ENV_LOCAL" 2>/dev/null; then
      err "$ENV_LOCAL 中缺 QINIU_ACCESS_KEY；本地需要七牛凭据来跑 wipe 脚本"
    fi
    # shellcheck disable=SC1090
    set -a; . "$ENV_LOCAL"; set +a
    node scripts/wipe-qiniu-bucket.mjs || err "七牛 dry-run 失败"

    # ===== 步骤 3/7: DB reset =====
    log "[3/7] 重置数据库（migrate reset --skip-seed）..."
    remote_compose "exec app-claude node /app/node_modules/prisma/build/index.js migrate reset --force --skip-seed"
    log "数据库已重置（全部迁移已重新执行）"
    # M2.6 阶段 7：reset 后 ems_app role 重建，需重设 LOGIN 密码（幂等）
    cmd_set_ems_app_password

    # ===== 步骤 3b: 显式清空学校字典（用户要求 2026-06-02）=====
    # migrate reset 已隐式清空所有表（含 school_dicts），此步为显式可见兜底。
    # 决策：学校字典由用户在系统设置 UI 干净导入管理，迁移/seed 不灌字典，db-reset 确保字典空。
    log "[3b] 显式清空学校字典（school_dicts + campus_schools，可见兜底）..."
    ssh_cmd 'cd /opt/ems && set -a && . .env.production.local && set +a && docker exec -e PGPASSWORD="$POSTGRES_PASSWORD" postgres-claude psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -c "DELETE FROM campus_schools; DELETE FROM school_dicts;"' \
      && log "✅ 学校字典已清空" || warn "学校字典清理失败（migrate reset 应已清，可忽略）"

    # ===== 步骤 4/7: 七牛 wipe =====
    log "[4/7] 清空七牛 bucket ${QINIU_BUCKET}..."
    node scripts/wipe-qiniu-bucket.mjs --execute --i-know-this-is-prod || err "七牛清空失败/被取消"

    # ===== 步骤 5/7: Meili 索引 =====
    log "[5/7] 清空 Meilisearch 索引..."
    # 进容器调 meili API（用容器内 env 中的 MEILI_MASTER_KEY，避免本地 leak）
    ssh_cmd "docker exec app-claude sh -c '
      MK=\$MEILI_MASTER_KEY
      INDEXES=\$(wget -qO- --header=\"Authorization: Bearer \$MK\" http://meilisearch-claude:7700/indexes | grep -oE \"\\\"uid\\\":\\\"[^\\\"]+\\\"\" | sed \"s/\\\"uid\\\":\\\"//;s/\\\"//\")
      for idx in \$INDEXES; do
        echo \"  删除索引 \$idx\"
        wget -qO- --method=DELETE --header=\"Authorization: Bearer \$MK\" http://meilisearch-claude:7700/indexes/\$idx > /dev/null
      done
    '" || warn "Meili 清理失败（不影响 DB 重置，可手动 ssh 后 curl -X DELETE）"

    # ===== 步骤 6/7: Redis FLUSHDB =====
    log "[6/7] 清空 Redis（BullMQ 队列 + repeat scheduler）..."
    ssh_cmd "docker exec redis-claude sh -c 'redis-cli -a \$REDIS_PASSWORD FLUSHDB' 2>&1 | grep -v Warning" || warn "Redis 清理失败（可手动 ssh 后 redis-cli FLUSHDB）"

    # ===== 步骤 6.5/7: 同步本地最新 seed 到容器 =====
    # Why: cmd_db_reset 步骤 7/7 跑的是容器内的 seed-prod.cjs，但容器是上次 ssh-deploy 时的镜像快照；
    #   本地 seed 改动如果还没 ssh-deploy 就跑 db-reset，用的是旧版 seed → 改动不生效（lessons #212 踩坑）。
    #   docker cp 秒级覆盖镜像里的旧版，保证 db-reset 始终用本地最新 seed。
    # 风险：本地 schema 改了但镜像里 prisma client 没更新 → seed 跑时报字段错误。
    #   兜底：错误信息会直接展示，提示用户先跑 ssh-deploy 把 schema/client 一并部署。
    log "🔄 同步本地最新 seed 到容器（[7/7] 前置子步骤，覆盖镜像内旧版避免 lessons #212 踩坑）..."
    # /tmp 中转：VPS /opt/ems/prisma/ 目录不存在（ssh-deploy 历史只 scp compose+env 到顶层），
    #   走 /opt/ems 子目录会因目标父目录不存在而 scp 失败（Codex stop-time review 拦截）
    local seed_files=(
      "prisma/seed-prod.cjs"
      "prisma/seed-prod.ts"
      "prisma/seed.ts"
      "prisma/seed-class-levels.ts"
    )
    for f in "${seed_files[@]}"; do
      if [ -f "$f" ]; then
        local bn
        bn=$(basename "$f")
        scp -P "$VPS_PORT" "$f" "${VPS_USER}@${VPS_HOST}:/tmp/${bn}" >/dev/null
        ssh_cmd "docker cp /tmp/${bn} app-claude:/app/${f} && rm -f /tmp/${bn}" >/dev/null
        log "  ✅ 同步 $f"
      fi
    done
    # seed-data/ 目录：seed-prod.cjs 的 require('./seed-data/index.cjs') 依赖，必须整目录随附，
    #   否则热同步推了新 seed-prod.cjs 却用旧/缺失 seed-data（Codex stop-time review 拦截）。
    # scp 前先清 /tmp/seed-data，防上一轮残留致 scp -r 嵌套 + docker cp 推回旧目录（Codex stop-time review）。
    if [ -d "prisma/seed-data" ]; then
      ssh_cmd "rm -rf /tmp/seed-data" >/dev/null
      scp -P "$VPS_PORT" -r prisma/seed-data "${VPS_USER}@${VPS_HOST}:/tmp/seed-data" >/dev/null
      # cp 与清理拆两次 ssh：cp 失败的退出码独立传播触发 set -e，不被尾部 rm 的成功码吞掉（Codex 第四轮）。
      ssh_cmd "docker exec -u root app-claude rm -rf /app/prisma/seed-data && docker cp /tmp/seed-data app-claude:/app/prisma/seed-data" >/dev/null
      ssh_cmd "rm -rf /tmp/seed-data" >/dev/null || true
      log "  ✅ 同步 prisma/seed-data/（目录）"
    fi

    # ===== 步骤 7/7: 写入种子 =====
    echo ""
    log "[7/7] 写入生产种子数据..."
    read -rsp "请输入 admin 初始密码（至少8位，输入不回显）: " admin_pw
    echo ""
    if [ ${#admin_pw} -lt 8 ]; then
      err "密码长度不足 8 位"
    fi
    read -rsp "再次输入确认密码: " admin_pw2
    echo ""
    if [ "$admin_pw" != "$admin_pw2" ]; then
      err "两次输入不一致"
    fi
    # base64 中转传密码：规避「本地双引号 → ssh → 远端 shell」两层解析对空格/shell 元字符的破坏。
    #   历史 bug（2026-06-14）：裸 ${admin_pw} 含空格/分号时被远端 shell 分词，密码碎片被当成命令
    #   （`980519: command not found`）→ docker compose exec 参数错位 → seed 静默失败、admin 没建成。
    #   base64 只含 [A-Za-z0-9+/=]，两层 shell 都安全；容器内 node -e 解码回原密码注入 env 再 seed。
    local admin_pw_b64
    admin_pw_b64=$(printf '%s' "$admin_pw" | base64 | tr -d '\n')
    remote_compose "exec -e ADMIN_INITIAL_PASSWORD_B64=${admin_pw_b64} app-claude node -e 'process.env.ADMIN_INITIAL_PASSWORD=Buffer.from(process.env.ADMIN_INITIAL_PASSWORD_B64||\"\",\"base64\").toString(\"utf8\");require(\"/app/prisma/seed-prod.cjs\")'"
    log "种子数据已写入（6 角色 + admin + 12 课程级别 + 7 优惠政策）"

    echo ""
    log "🎉 生产环境重置完成！"
    info "  备份文件: ${VPS_EMS_DIR}/backups/${backup_file}（${backup_size}）"
    info "  admin 密码: 刚才你设置的"
    info "  访问地址: https://ems.ben-le.cn"
    echo ""
    warn "建议立即执行 smoke test：登录 → 建学生 → 建订单 → offline 支付 → 退费全流程"

  else
    # 开发环境：直接 reset + seed（dev 七牛 bucket 不动，避免误删 dev 测试数据）
    log "[dev] 重置数据库..."
    compose exec app-claude npx prisma migrate reset --force
    # M2.6 阶段 7：reset 后重设 ems_app 密码
    cmd_set_ems_app_password
    log "重新导入种子数据..."
    compose exec app-claude npx prisma db seed
    log "开发环境数据库重置完成（dev 七牛/Meili/Redis 未清理；如需手动跑：)"
    info "  Meili: docker exec app-claude curl -X DELETE -H \"Authorization: Bearer \$MEILI_MASTER_KEY\" http://meilisearch-claude:7700/indexes/<idx>"
    info "  Redis: docker exec redis-claude redis-cli -a \$REDIS_PASSWORD FLUSHDB"
    info "  七牛 dev bucket: node scripts/wipe-qiniu-bucket.mjs --execute（dev bucket 不含 prod 字样自动放行）"
  fi
}

AGE_KEY_FILE="${SOPS_AGE_KEY_FILE:-$HOME/.config/sops/age/keys.txt}"

cmd_encrypt() {
  if ! command -v sops >/dev/null 2>&1; then
    err "sops 未安装。请先 brew install sops age"
  fi
  if [ ! -f "$ENV_LOCAL" ]; then
    err "$ENV_LOCAL 不存在，无明文可加密"
  fi
  if [ ! -f "$AGE_KEY_FILE" ]; then
    err "age key 文件不存在: $AGE_KEY_FILE\n  生成方法: age-keygen -o $AGE_KEY_FILE"
  fi
  local enc_file="${ENV_LOCAL}.enc"
  log "加密 $ENV_LOCAL → $enc_file ..."
  SOPS_AGE_KEY_FILE="$AGE_KEY_FILE" sops --input-type dotenv --output-type dotenv -e "$ENV_LOCAL" > "$enc_file" || err "sops 加密失败"
  log "✅ 已生成 ${enc_file}（可提交 Git）"
  info "如需 round-trip 验证：./deploy.sh $ENV decrypt"
}

cmd_tunnel_check() {
  if [ "$ENV" != "dev" ]; then
    err "tunnel-check 仅支持 dev 环境（prod 用 Caddy + Let's Encrypt 不走 Tunnel）"
  fi
  log "检查 tunnel-claude 容器..."
  if ! docker ps --format '{{.Names}}' | grep -q "^tunnel-claude$"; then
    err "tunnel-claude 容器未运行，先 ./deploy.sh dev up"
  fi

  log "拉最近 20 行日志..."
  local logs
  logs=$(docker logs tunnel-claude --tail 20 2>&1)

  if echo "$logs" | grep -qE "Registered tunnel connection|connector_id"; then
    log "✅ Cloudflare Tunnel 健康（找到 Registered 记录）"
  elif echo "$logs" | grep -qE "198\.18\.[0-9]+\.[0-9]+|TLS handshake.*EOF"; then
    err "❌ 检测到 Clash fake-ip 陷阱（lessons #156）。修复：\n  Clash dns.fake-ip-filter 加 '+.argotunnel.com' '+.cftunnel.com'\n  改完后：docker restart tunnel-claude"
  else
    warn "未找到明确健康/异常信号，原始日志："
    echo "$logs" | tail -10
  fi

  log "测试公网访问..."
  if curl -sSf --max-time 8 https://ems-dev-claude.ben-le.net/api/health > /dev/null 2>&1; then
    log "✅ 公网访问 https://ems-dev-claude.ben-le.net 正常"
  else
    warn "公网访问失败，可能 Tunnel 中断或 app-claude 未就绪"
  fi
}

cmd_decrypt() {
  if ! command -v sops >/dev/null 2>&1; then
    err "sops 未安装。请先 brew install sops age"
  fi
  local enc_file="${ENV_LOCAL}.enc"
  if [ ! -f "$enc_file" ]; then
    err "$enc_file 不存在"
  fi
  if [ ! -f "$AGE_KEY_FILE" ]; then
    err "本地无 age private key（${AGE_KEY_FILE}）。\n  新成员请联系 admin：发送你的 age public key 加入 .sops.yaml"
  fi
  log "解密 $enc_file → $ENV_LOCAL ..."
  SOPS_AGE_KEY_FILE="$AGE_KEY_FILE" sops --input-type dotenv --output-type dotenv -d "$enc_file" > "$ENV_LOCAL" || err "sops 解密失败"
  chmod 600 "$ENV_LOCAL"
  log "✅ 已生成 ${ENV_LOCAL}（chmod 600）"
  warn "注意：sops dotenv 模式会丢失空行和注释（不影响运行；KEY=VALUE 严格保留）"
}

# 旧 CDN 章/签名 re-host 到七牛（容器内 node 执行，用容器各自 dev/prod 七牛凭据）。
# 为什么容器内：prod 七牛凭据只在容器；prod standalone 无 tsx/TS 源 → 必须 node 直跑 .cjs（仿 seed-prod.cjs）。
# 范围：campus.contractSealUrl + agreement.signatureUrl；课程图/头像不动（plan Part E）。幂等可重跑补残量。
# 用法：./deploy.sh prod rehost-files [--dry-run]
cmd_rehost_files() {
  local dry="${1:-}"
  if [ "$ENV" = "prod" ]; then
    log "[prod] 同步 rehost-legacy-files.cjs 到容器（/tmp 中转）..."
    scp -P "$VPS_PORT" scripts/rehost-legacy-files.cjs "${VPS_USER}@${VPS_HOST}:/tmp/rehost-legacy-files.cjs" >/dev/null
    ssh_cmd "docker cp /tmp/rehost-legacy-files.cjs app-claude:/app/rehost-legacy-files.cjs && rm -f /tmp/rehost-legacy-files.cjs" >/dev/null
    log "[prod] 容器内 re-host 章/签名 → 七牛 ${dry}..."
    remote_compose "exec app-claude node /app/rehost-legacy-files.cjs ${dry}"
  else
    log "[dev] 容器内 re-host 章/签名 → 七牛 ${dry}..."
    compose exec app-claude node /app/scripts/rehost-legacy-files.cjs ${dry}
  fi
}

# 主入口
case "$CMD" in
  up)      cmd_up ;;
  down)    cmd_down ;;
  restart) cmd_restart ;;
  build)   cmd_build ;;
  migrate) cmd_migrate ;;
  seed)    cmd_seed ;;
  set-ems-app-password) cmd_set_ems_app_password ;;
  logs)    cmd_logs ;;
  status)  cmd_status ;;
  deploy)     cmd_deploy ;;
  ssh-deploy) cmd_ssh_deploy ;;
  compose-only) cmd_compose_only ;;
  db-reset)   cmd_db_reset ;;
  encrypt)    cmd_encrypt ;;
  decrypt)    cmd_decrypt ;;
  tunnel-check) cmd_tunnel_check ;;
  rehost-files) cmd_rehost_files "${3:-}" ;;
  *)
    err "未知命令: ${CMD}（运行 $0 查看帮助）"
    ;;
esac
