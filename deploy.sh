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
  echo -e "${CYAN}用法:${NC} $0 [dev|prod] {up|down|restart|build|migrate|seed|logs|status|deploy|ssh-deploy|db-reset} [--skip-seed]"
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
  echo "    logs       - 查看服务日志"
  echo "    status     - 查看服务状态"
  echo "    deploy     - 完整部署（构建+启动+迁移）"
  echo "    ssh-deploy - 本地构建 → 传输镜像到 VPS → 远程重启（仅 prod）"
  echo "    db-reset   - 重置数据库到初始状态（清空数据+重新迁移+种子）"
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
    err "未知环境: $ENV（仅支持 dev 或 prod）"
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
}

cmd_seed() {
  check_env
  log "[$ENV] 执行种子数据..."
  compose exec app-claude npx prisma db seed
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

cmd_ssh_deploy() {
  if [ "$ENV" != "prod" ]; then
    err "ssh-deploy 仅支持 prod 环境"
  fi
  check_env

  # 1a. 本地 native build（Mac 原生速度，~30s）
  # build-effectivity 兜底：Next.js 每次 build 应生成新 BUILD_ID，对比变化确认 build 真跑了
  # （历史 bug：deploy 在 background bash 跑 + grep 过滤 stdout 时 build 步骤的异常被遮蔽，docker 打包旧产物上线）
  log "[ssh-deploy] 步骤 1/6: 本地 native build..."
  local before_build_id
  before_build_id=$(cat .next/BUILD_ID 2>/dev/null || echo "none")
  npx prisma generate
  npm run build
  local after_build_id
  after_build_id=$(cat .next/BUILD_ID 2>/dev/null || echo "none")
  if [ "$after_build_id" = "none" ]; then
    err "build 未产出 .next/BUILD_ID → npm run build 失败"
  fi
  if [ "$before_build_id" = "$after_build_id" ]; then
    err "build 跳过：BUILD_ID 未变化（${after_build_id}）→ Next.js 可能复用了旧产物。修复：rm -rf .next 后重跑"
  fi
  log "本地 build 完成（BUILD_ID: ${after_build_id}）"

  # 1b. Docker 只做打包（安装 linux/amd64 runtime 依赖 + COPY 产物，~1min）
  log "[ssh-deploy] 步骤 2/6: 打包 Docker 镜像 (linux/amd64)..."
  docker build --platform linux/amd64 -t "$IMAGE_NAME" .
  log "镜像打包完成"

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

  # 6. 传输 compose 和 env 文件，重启服务
  log "[ssh-deploy] 步骤 6/6: 重启服务..."
  scp -P "$VPS_PORT" "$COMPOSE_FILE" "${VPS_USER}@${VPS_HOST}:${VPS_EMS_DIR}/docker-compose.prod.yml"
  scp -P "$VPS_PORT" "$ENV_FILE" "${VPS_USER}@${VPS_HOST}:${VPS_EMS_DIR}/.env.production"
  if [ -f "$ENV_LOCAL" ]; then
    scp -P "$VPS_PORT" "$ENV_LOCAL" "${VPS_USER}@${VPS_HOST}:${VPS_EMS_DIR}/.env.production.local"
  fi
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

# 远程 compose 命令（在 VPS 上执行 docker compose）
remote_compose() {
  ssh_cmd "cd ${VPS_EMS_DIR} && docker compose -f docker-compose.prod.yml --env-file .env.production --env-file .env.production.local $*"
}

cmd_db_reset() {
  check_env

  if [ "$ENV" = "prod" ]; then
    echo ""
    warn "⚠️  即将重置生产数据库！所有数据将被清空！"
    warn "操作内容: 删除全部表 → 重新迁移 → 写入初始种子数据"
    echo ""
    read -rp "确认重置生产数据库？输入 YES 继续: " confirm
    if [ "$confirm" != "YES" ]; then
      log "已取消"
      return
    fi

    # 备份当前数据库
    log "备份当前数据库..."
    local backup_file="ems-before-reset-$(date +%Y%m%d-%H%M%S).sql.gz"
    ssh_cmd "docker exec postgres-claude pg_dump -U \$(docker exec postgres-claude printenv POSTGRES_USER) ems | gzip > ${VPS_EMS_DIR}/backups/${backup_file}"
    log "备份已保存: ${VPS_EMS_DIR}/backups/${backup_file}"

    # 重置: prisma migrate reset 默认会跑 package.json#prisma.seed（dev seed），生产不需要
    # 加 --skip-seed 跳过自动 seed，下面手动跑 seed-prod.ts
    log "重置数据库..."
    remote_compose "exec app-claude node /app/node_modules/prisma/build/index.js migrate reset --force --skip-seed"
    log "数据库已重置（全部迁移已重新执行）"

    # 写入生产种子数据
    read -rp "请输入 admin 初始密码（至少8位）: " admin_pw
    if [ ${#admin_pw} -lt 8 ]; then
      err "密码长度不足 8 位"
    fi
    remote_compose "exec -e ADMIN_INITIAL_PASSWORD=${admin_pw} app-claude node /app/prisma/seed-prod.cjs"
    log "种子数据已写入"

    echo ""
    log "🎉 数据库重置完成！"
    info "admin 密码: 你刚才设置的密码"
    info "备份文件: ${VPS_EMS_DIR}/backups/${backup_file}"

  else
    # 开发环境：直接 reset + seed
    log "[dev] 重置数据库..."
    compose exec app-claude npx prisma migrate reset --force
    log "重新导入种子数据..."
    compose exec app-claude npx prisma db seed
    log "开发环境数据库重置完成"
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
  logs)    cmd_logs ;;
  status)  cmd_status ;;
  deploy)     cmd_deploy ;;
  ssh-deploy) cmd_ssh_deploy ;;
  db-reset)   cmd_db_reset ;;
  *)
    err "未知命令: $CMD（运行 $0 查看帮助）"
    ;;
esac
