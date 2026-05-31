#!/usr/bin/env bash
# dev 端到端验证：06d 归档 → 06j 清理 → 重跑改后的 06_products，
# 验证迁入旧课 SKU 的 status 保持 0（B 防复发生效，不被翻回上架）。
set -uo pipefail
ROOT=/Users/lvjinjian/ljj/ems/claude
cd "$ROOT"
PSQL="bash scripts/migrate-legacy/lib/psql.sh dev"
SQL="scripts/migrate-legacy/_sql/count_legacy_course_sku_status.sql"

echo "════════ 1. 基线：dev 迁入旧课 SKU status 分布（当前可能含被污染的上架）════════"
$PSQL "$SQL"

echo "════════ 2. 06d 归档迁入 SKU（dev apply）════════"
npx tsx scripts/migrate-legacy/06d_archive_legacy_skus.ts --apply || { echo "❌ 06d 失败"; exit 1; }

echo "════════ 3. 06j 清理迁入旧课（dev apply）════════"
npx tsx scripts/migrate-legacy/06j_cleanup_legacy_courses.ts --apply || { echo "❌ 06j 失败"; exit 1; }

echo "════════ 4. 归档后 SKU status 分布（应全 0）════════"
$PSQL "$SQL"

echo "════════ 5. 重跑【改后】06_products（dev apply）— 关键：不应翻回上架 ════════"
npx tsx scripts/migrate-legacy/06_products.ts --apply || { echo "❌ 06_products 失败"; exit 1; }

echo "════════ 6. 重跑后 SKU status 分布（B 生效 ⇒ 仍全 0；若出现 status=1 则 B 失败）════════"
$PSQL "$SQL"
echo "✅ 编排跑完，请核对第 4 段与第 6 段一致（都全 0）。"
