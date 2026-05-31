#!/usr/bin/env bash
# prod 回滚：重跑 06d 归档 + 06j 清理，把被 06_products 重跑复活的迁入旧课/SKU 重新下架。
# 06d/06j 幂等、自带门禁、apply 时自动 pg_dump；只动 idmap 内迁入数据，不碰新建课。
# 用法：bash rollback_products_prod.sh dryrun   # 预演（事务回滚，不落库）
#       bash rollback_products_prod.sh apply    # 真写 prod（自动 pg_dump 兜底）
set -uo pipefail
ROOT=/Users/lvjinjian/ljj/ems/claude
cd "$ROOT"

# 1. SSH 隧道（15432→VPS 127.0.0.1:21432）
if ! nc -z 127.0.0.1 15432 2>/dev/null; then
  ssh -f -N -L 15432:127.0.0.1:21432 deploy@ems.ben-le.cn
fi
nc -z 127.0.0.1 15432 2>/dev/null || { echo "tunnel down"; exit 1; }

# 2. prod superuser 凭证拼 PROD_DIRECT_URL（密码 URL 编码不打印）
set -a; . "$ROOT/.env.production.local"; set +a
ENC_PWD=$(python3 -c "import urllib.parse,os;print(urllib.parse.quote(os.environ['POSTGRES_PASSWORD'],safe=''))")
export PROD_DIRECT_URL="postgresql://${POSTGRES_USER}:${ENC_PWD}@127.0.0.1:15432/${POSTGRES_DB}?schema=public"
echo "PROD_DIRECT_URL host -> ${PROD_DIRECT_URL##*@}"

MODE="${1:-dryrun}"
FLAG=""
if [ "$MODE" = "apply" ]; then
  FLAG="--apply"
fi
echo "======== mode: $MODE ========"

echo "======== 06d archive migrated SKU (prod) ========"
npx tsx scripts/migrate-legacy/06d_archive_legacy_skus.ts --prod $FLAG || { echo "06d failed"; exit 1; }

echo "======== 06j cleanup migrated courses (prod) ========"
npx tsx scripts/migrate-legacy/06j_cleanup_legacy_courses.ts --prod $FLAG || { echo "06j failed"; exit 1; }

echo "======== rollback orchestration done ($MODE) ========"
