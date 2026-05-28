#!/usr/bin/env bash
# 检测 prisma schema.prisma 与 migrations/ 目录是否有漂移
# 用法：./scripts/check-schema-drift.sh
# 退出码：0=无漂移；1=有漂移（输出待生成的 SQL）；2=工具错误
#
# 设计：临时 shadow DB（用现有 postgres-claude 容器），跑完 drop
# 防 lessons #139 复发：CI 应把这条当 pre-merge gate

set -euo pipefail

DB_CONTAINER="${DB_CONTAINER:-postgres-claude}"
DB_USER="${DB_USER:-ems}"
SHADOW_DB="ems_drift_check_$$"
# M2.6 阶段 7：shadow DB 创建与 drift diff 需 DDL，强制走 superuser 连接（DIRECT_URL > DATABASE_URL）
# 因 DATABASE_URL 可能已切到非 superuser ems_app（无 CREATE DATABASE 权限）
SHADOW_URL="postgresql://${DB_USER}:${POSTGRES_PASSWORD:-ems_dev_2026}@localhost:20432/${SHADOW_DB}?schema=public"
DEV_URL="${DIRECT_URL:-${DATABASE_URL:-postgresql://${DB_USER}:${POSTGRES_PASSWORD:-ems_dev_2026}@localhost:20432/ems?schema=public}}"

# 颜色
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; NC='\033[0m'
ok()   { echo -e "${GREEN}✅${NC} $1"; }
warn() { echo -e "${YELLOW}⚠️ ${NC} $1"; }
err()  { echo -e "${RED}❌${NC} $1" >&2; }

# 校验 docker 容器在跑
if ! docker ps --format '{{.Names}}' | grep -q "^${DB_CONTAINER}$"; then
  err "Postgres 容器 ${DB_CONTAINER} 未运行；请先 ./deploy.sh dev up"
  exit 2
fi

# 创建临时 shadow DB
docker exec "${DB_CONTAINER}" psql -U "${DB_USER}" -c "CREATE DATABASE \"${SHADOW_DB}\";" >/dev/null 2>&1 || {
  err "无法创建 shadow DB ${SHADOW_DB}"
  exit 2
}
trap 'docker exec "${DB_CONTAINER}" psql -U "${DB_USER}" -c "DROP DATABASE IF EXISTS \"${SHADOW_DB}\";" >/dev/null 2>&1 || true' EXIT

# 跑 diff
DIFF_OUTPUT=$(DATABASE_URL="${DEV_URL}" npx prisma migrate diff \
  --from-migrations ./prisma/migrations \
  --to-schema-datamodel ./prisma/schema.prisma \
  --shadow-database-url "${SHADOW_URL}" \
  --script 2>&1 | grep -v "^--\|^$\|warn\|deprecated\|migration\|For more" || true)

if [ -z "${DIFF_OUTPUT}" ]; then
  ok "schema.prisma 与 migrations/ 完全一致，无漂移"
  exit 0
fi

LINES=$(echo "${DIFF_OUTPUT}" | wc -l | tr -d ' ')
err "检测到 schema 漂移 (${LINES} 条 SQL 操作待补 migration)："
echo "${DIFF_OUTPUT}" | sed 's/^/  /'
echo ""
warn "修复方案："
warn "  1. 运行 'npx prisma migrate dev --name <描述>' 自动生成 migration（推荐）"
warn "  2. 或人工建 migration 目录并裁剪上面 SQL（用 IF NOT EXISTS 兜幂等）"
warn "禁止用 'prisma db push'（会让 dev 偷偷漂移，prod 缺东西） — 见 lessons #139"
exit 1
