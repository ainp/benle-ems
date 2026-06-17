#!/usr/bin/env bash
# dev ← prod 全量 data-only 重镜像（恢复被误删的 dev 数据）
#
# 背景：ENABLE_RLS=false 跑全量集成测试时，失败测试的 afterAll 用 undefined 变量
#   deleteMany（空 where = 删整表，lessons #310）清空了 order_items / order_item_periods /
#   迁移课程目录 / classes.courseId。dev 是 prod 镜像，从 prod 全量恢复。
#
# 设计：
#   - data-only（保留 dev 领先 prod 的 schema：双账户 accountType 列；COPY 用 prod 列清单，
#     dev 多出的 accountType 列自动 NULL = 正确的「历史数据」态）。
#   - 排除 _prisma_migrations（dev 领先一个 migration，不能被 prod 覆盖回退）。
#   - session_replication_role=replica 禁 FK 触发器，COPY 顺序无关。
#   - 先整库备份 dev 兜底，失败可回滚。
#   - bash 脚本（非 zsh 内联）→ 规避 zsh ssh wrapper（lessons #310）。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# ── dev env ──
set -a
[ -f .env.development ] && . .env.development
[ -f .env.development.local ] && . .env.development.local
set +a
: "${POSTGRES_USER:?dev 缺 POSTGRES_USER}"; : "${POSTGRES_DB:?dev 缺 POSTGRES_DB}"; : "${POSTGRES_PASSWORD:?dev 缺 POSTGRES_PASSWORD}"
DEV_USER="$POSTGRES_USER"; DEV_DB="$POSTGRES_DB"; DEV_PW="$POSTGRES_PASSWORD"

VPS_HOST="${VPS_HOST:-ems.ben-le.cn}"; VPS_USER="${VPS_USER:-deploy}"; VPS_PORT="${VPS_PORT:-22}"

TS="$(date +%Y%m%d-%H%M%S)"
BK="/tmp/dev-backup-${TS}.sql.gz"
PRODDUMP="/tmp/prod-data-${TS}.sql"

DC=(docker compose -f docker-compose.dev.yml exec -T -e PGPASSWORD="$DEV_PW" postgres-claude)

echo "═══ [1/6] 兜底：整库备份当前 dev → $BK ═══"
"${DC[@]}" pg_dump -U "$DEV_USER" -d "$DEV_DB" | gzip > "$BK"
echo "    dev 备份: $(du -h "$BK" | cut -f1)"

echo "═══ [2/6] 从 prod 导出 data-only（排除 _prisma_migrations）═══"
ssh -p "$VPS_PORT" "${VPS_USER}@${VPS_HOST}" \
  'cd /opt/ems && set -a && . .env.production.local && set +a && docker exec -i -e PGPASSWORD="$POSTGRES_PASSWORD" postgres-claude pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --data-only --exclude-table-data=public._prisma_migrations' \
  > "$PRODDUMP"
echo "    prod dump: $(du -h "$PRODDUMP" | cut -f1)"
if [ ! -s "$PRODDUMP" ]; then echo "❌ prod dump 为空，中止（dev 未改动，备份在 $BK）"; exit 1; fi

echo "═══ [3/6] 生成 dev TRUNCATE 表清单（除 _prisma_migrations）═══"
TRUNC="$("${DC[@]}" psql -U "$DEV_USER" -d "$DEV_DB" -t -A -c \
  "SELECT string_agg(format('public.%I', tablename), ', ') FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'")"
[ -n "$TRUNC" ] || { echo "❌ TRUNCATE 清单为空，中止"; exit 1; }

echo "═══ [4/6] dev：TRUNCATE 全表 + 载入 prod 数据（replica 禁 FK）═══"
{
  echo "SET session_replication_role = replica;"
  echo "TRUNCATE TABLE ${TRUNC} CASCADE;"
  cat "$PRODDUMP"
  echo "SET session_replication_role = DEFAULT;"
} | "${DC[@]}" psql -U "$DEV_USER" -d "$DEV_DB" -v ON_ERROR_STOP=1 -q

echo "═══ [5/6] 校验关键表 dev 计数 ═══"
"${DC[@]}" psql -U "$DEV_USER" -d "$DEV_DB" -c \
  "SELECT 'courses' t, count(*) c FROM courses UNION ALL SELECT 'course_skus', count(*) FROM course_skus UNION ALL SELECT 'period_templates', count(*) FROM course_sku_period_templates UNION ALL SELECT 'order_items', count(*) FROM order_items UNION ALL SELECT 'order_item_periods', count(*) FROM order_item_periods UNION ALL SELECT 'orders', count(*) FROM orders UNION ALL SELECT 'classes_with_courseId', count(*) FROM classes WHERE \"courseId\" IS NOT NULL ORDER BY t"

echo "═══ [6/6] 完成。dev 兜底备份保留在 ${BK} ，确认无误后可删 ═══"
