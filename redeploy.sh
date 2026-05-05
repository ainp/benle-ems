#!/bin/bash
# 快捷部署：TypeScript 检查 + 生产 ssh-deploy（含本地 build + 镜像打包/传输 + 远程迁移 + 幂等种子）
# 用法：./redeploy.sh
#
# 等价于：
#   1. npx tsc --noEmit         （类型检查，零错误才继续）
#   2. ./deploy.sh prod ssh-deploy
#      内部已包含：本地 npm run build → docker build → 导出 → scp → 远程加载 → 启动 → migrate deploy → 幂等 seed
#
# 失败重试：SSH 传输偶尔会被远端断开（"Connection closed by"），脚本失败时直接重跑即可（镜像 layer 已缓存，build 几乎瞬时）。

set -euo pipefail

cd "$(dirname "$0")"

CYAN='\033[0;36m'
GREEN='\033[0;32m'
RED='\033[0;31m'
NC='\033[0m'

step() { echo -e "${CYAN}▶ $1${NC}"; }
ok()   { echo -e "${GREEN}✓ $1${NC}"; }
err()  { echo -e "${RED}✗ $1${NC}"; exit 1; }

step "1/2 TypeScript 检查"
if npx tsc --noEmit; then
  ok "TypeScript 零错误"
else
  err "TypeScript 检查失败，请先修复后再部署"
fi

step "2/2 生产部署（local build → image → scp → remote restart → migrate → seed）"
./deploy.sh prod ssh-deploy

ok "全部完成 — https://ems.ben-le.cn"
