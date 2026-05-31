#!/usr/bin/env bash
#
# psql.sh — 迁移工程统一 psql 执行器（dev / prod）
#
# 为什么存在：把 SQL 放进 .sql 文件（或 -c "..."），调用命令本身极短、零嵌套引号，
#   SQL 内容经 stdin 管道喂给 `psql -f -`，远端 ssh/docker 命令字符串是「固定常量」，
#   永远不含 SQL 文本 → 从源头规避「The model's tool call could not be parsed」
#   （超长 / 深嵌套引号 / 含中文的内联命令撑爆 tool-call JSON 序列化）。
#
# 安全：
#   - prod 密码在 VPS 远端 .env.production.local 加载（单引号远端命令内展开），
#     绝不经本地 shell / 进程列表 / 命令历史。
#   - 连的是「新库」(EMS dev/prod Postgres)，不是旧库 MySQL；旧库只读铁律由各迁移脚本自保，与本工具无关。
#   - 用 POSTGRES_USER（superuser）连接：探查 / 字典镜像等需绕过 RLS 看全量，符合用途。
#
# 用法：
#   scripts/migrate-legacy/lib/psql.sh dev  scripts/migrate-legacy/_sql/x.sql
#   scripts/migrate-legacy/lib/psql.sh prod scripts/migrate-legacy/_sql/x.sql
#   scripts/migrate-legacy/lib/psql.sh dev  -c "SELECT count(*) FROM school_dicts WHERE city='武汉'"
#
# 连接约定与 deploy.sh 一致：容器名 postgres-claude；dev 用 compose exec -T，prod 用 ssh + docker exec -i。

set -euo pipefail

ENV="${1:-}"; shift || true
case "$ENV" in
  dev|prod) ;;
  *) echo "用法: psql.sh <dev|prod> <file.sql | -c \"SQL\">" >&2; exit 2 ;;
esac

# SQL 来源：-c 内联 或 文件 → 统一成 stdin
if [ "${1:-}" = "-c" ]; then
  SQL_SRC="cmd"; SQL_TEXT="${2:-}"
  [ -n "$SQL_TEXT" ] || { echo "❌ -c 后缺少 SQL 文本" >&2; exit 2; }
else
  SQL_SRC="file"; SQL_FILE="${1:-}"
  { [ -n "$SQL_FILE" ] && [ -f "$SQL_FILE" ]; } || { echo "❌ SQL 文件不存在: ${SQL_FILE:-(空)}" >&2; exit 2; }
fi

# 定位 repo 根（本脚本在 scripts/migrate-legacy/lib/）以便加载 dev env / 引用相对路径
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT"

# 把 SQL 喂到 stdout，供下游管道；file 模式相对路径已在 repo 根
feed() {
  if [ "$SQL_SRC" = "cmd" ]; then printf '%s\n' "$SQL_TEXT"; else cat "$SQL_FILE"; fi
}

if [ "$ENV" = "dev" ]; then
  # dev：本地加载 env 拿密码，compose exec -T 走容器内 psql
  set -a
  [ -f .env.development ] && . .env.development
  [ -f .env.development.local ] && . .env.development.local
  set +a
  : "${POSTGRES_USER:?dev 缺 POSTGRES_USER（检查 .env.development(.local)）}"
  : "${POSTGRES_DB:?dev 缺 POSTGRES_DB}"
  : "${POSTGRES_PASSWORD:?dev 缺 POSTGRES_PASSWORD}"

  ENVFILES=(--env-file .env.development)
  [ -f .env.development.local ] && ENVFILES+=(--env-file .env.development.local)

  feed | docker compose -f docker-compose.dev.yml "${ENVFILES[@]}" \
    exec -T -e PGPASSWORD="$POSTGRES_PASSWORD" postgres-claude \
    psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -f -
else
  # prod：远端单引号命令字符串（密码在 VPS 加载，本地不展开/不留痕）
  VPS_HOST="${VPS_HOST:-ems.ben-le.cn}"; VPS_USER="${VPS_USER:-deploy}"; VPS_PORT="${VPS_PORT:-22}"
  feed | ssh -p "$VPS_PORT" "${VPS_USER}@${VPS_HOST}" \
    'cd /opt/ems && set -a && . .env.production.local && set +a && docker exec -i -e PGPASSWORD="$POSTGRES_PASSWORD" postgres-claude psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -f -'
fi
