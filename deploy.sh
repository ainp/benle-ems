#!/bin/bash
set -euo pipefail

# ========================================
# EMS 部署脚本
# 用法: ./deploy.sh [dev|prod] {命令}
#
# 命令:
#   up       - 启动所有容器服务
#   down     - 停止所有容器服务
#   restart  - 重启服务
#   build    - 构建 Docker 镜像（仅 prod）
#   migrate  - 运行 Prisma 数据库迁移
#   seed     - 执行数据库种子数据
#   logs     - 查看服务日志
#   status   - 查看服务状态
#   deploy   - 完整部署（构建+启动+迁移）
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

if [[ -z "$ENV" || -z "$CMD" ]]; then
  echo -e "${CYAN}用法:${NC} $0 [dev|prod] {up|down|restart|build|migrate|seed|logs|status|deploy}"
  echo ""
  echo "  环境:"
  echo "    dev   - 本地开发环境（app + postgres + meilisearch + tunnel）"
  echo "    prod  - 生产环境（全套服务）"
  echo ""
  echo "  命令:"
  echo "    up       - 启动所有容器服务"
  echo "    down     - 停止所有容器服务"
  echo "    restart  - 重启服务"
  echo "    build    - 构建 Docker 镜像（仅 prod）"
  echo "    migrate  - 运行 Prisma 数据库迁移"
  echo "    seed     - 执行数据库种子数据"
  echo "    logs     - 查看服务日志"
  echo "    status   - 查看服务状态"
  echo "    deploy   - 完整部署（构建+启动+迁移）"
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

# 构建 docker compose 命令
compose() {
  local cmd="docker compose -f $COMPOSE_FILE --env-file $ENV_FILE"
  # 如果存在 .local 文件，追加加载（后加载的覆盖前面的）
  if [ -f "$ENV_LOCAL" ]; then
    cmd="$cmd --env-file $ENV_LOCAL"
  fi
  eval "$cmd $*"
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
  log "[prod] 构建 Docker 镜像..."
  compose build --no-cache app-claude
  log "构建完成"
}

cmd_migrate() {
  check_env
  log "[$ENV] 运行数据库迁移..."
  compose exec app-claude npx prisma migrate deploy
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
  info "访问地址: https://ems-claude.ben-le.net"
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
  deploy)  cmd_deploy ;;
  *)
    err "未知命令: $CMD（运行 $0 查看帮助）"
    ;;
esac
