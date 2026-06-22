#!/usr/bin/env bash
#
# dev-rehearsal-remigrate.sh — dev 彩排：改迁移代码后 dev 干净从头重迁验证
#
# 为什么存在（lessons #320）：
#   铁律 reset-remigrate 要求「改迁移代码 → dev 验证后再 prod」。但 `deploy.sh dev db-reset`
#   用 `prisma db seed`（= seed.ts 测试数据，污染 50 个测试校区），不能用于「dev=prod 镜像」彩排。
#   本脚本手动复刻 prod db-reset 的 seed-prod 骨架路径（绕过 seed.ts），固化本轮手动踩通的流程：
#     dump字典 → migrate reset --skip-seed → ems_app密码 → seed-prod骨架 → 还原字典 → 清idmap → migrate-all dev
#   下次改迁移代码（05_orders / migrate-all / patch / seed-data / schema 守卫）后，一键跑本脚本做 dev 彩排，
#   再按提示校验；全绿后才 prod 从头重迁（见 docs/prod-remigration-and-dev-mirror-runbook.md）。
#
# 用法：
#   bash scripts/dev-rehearsal-remigrate.sh
#
# 前置：dev 容器(app-claude / postgres-claude)运行中；.env.development.local + .env.test.local(ADMIN_PASS) 就位；
#       本地 prisma/seed-data 存在（git tracked；若丢失先 `git restore prisma/seed-data`，lessons #320）。
# 注意：dev 字典若之前为空，脚本会提示「需先在 dev UI 导字典」（03_students 有 minSchoolHits 门禁）。
#       本脚本会 pg_dump/restore 保留 dev 现有字典（dev-only 便利，不影响 prod「UI 唯一源」约定）。

set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# ── 加载 dev 凭证（zsh `.` source 当前目录文件需 ./ 前缀；bash 无此问题，统一写法）──
set -a
[ -f .env.development ] && . ./.env.development
[ -f .env.development.local ] && . ./.env.development.local
set +a
: "${POSTGRES_USER:?dev 缺 POSTGRES_USER（.env.development(.local)）}"
: "${POSTGRES_DB:?dev 缺 POSTGRES_DB}"
: "${POSTGRES_PASSWORD:?dev 缺 POSTGRES_PASSWORD}"

TS="$(date +%Y%m%d-%H%M%S)"
DICTS_BK="/tmp/dev-rehearsal-dicts-${TS}.sql"

echo "═══ [1/7] dump dev 学校字典（还原用，免手工重导）→ $DICTS_BK ═══"
docker exec -e PGPASSWORD="$POSTGRES_PASSWORD" postgres-claude \
  pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -t school_dicts --data-only --column-inserts \
  > "$DICTS_BK" 2>/dev/null || true
DICT_N=$(grep -c 'INSERT INTO' "$DICTS_BK" 2>/dev/null || true)
DICT_N=${DICT_N:-0}
echo "    字典 dump: $DICT_N 条"

echo "═══ [2/7] migrate reset --skip-seed（清库 + 重跑全 migration，不灌 seed.ts）═══"
docker exec app-claude npx prisma migrate reset --force --skip-seed >/dev/null
echo "    ✅ 已重置（表空 + 全 migration 重跑）"

echo "═══ [3/7] 重设 ems_app role 密码（reset 重建了 RLS role）═══"
./deploy.sh dev set-ems-app-password >/dev/null
echo "    ✅ ems_app 密码已同步"

echo "═══ [4/7] seed-prod 骨架（按容器是否 bind mount /app 选择路径）═══"
# mount 陷阱修复（2026-06-20）：dev 容器若把项目根整目录 bind mount 到 /app（热重载场景），
#   则容器内 /app/prisma 即本地文件 —— docker cp 多余，且 `rm -rf /app/prisma/seed-data`
#   会透 mount 把本地源也删掉（只能 git restore 救回）。故先探测 /app 是否 bind mount：
#   mount → 直接用容器内已挂载文件、跳过 rm+cp；无 mount（standalone 镜像）→ 保持原 cp 路径。
[ -d prisma/seed-data ] || { echo "❌ 本地缺 prisma/seed-data（git tracked）。先 `git restore prisma/seed-data` 再重跑。"; exit 1; }
APP_MOUNT_SRC=$(docker inspect app-claude --format '{{range .Mounts}}{{if eq .Destination "/app"}}{{.Source}}{{end}}{{end}}' 2>/dev/null || true)
if [ -n "$APP_MOUNT_SRC" ]; then
  echo "    检测到 /app bind mount（${APP_MOUNT_SRC}）→ 容器内即本地文件，跳过 docker cp（避免 rm 透 mount 删本地源）"
else
  docker cp prisma/seed-prod.cjs app-claude:/app/prisma/seed-prod.cjs >/dev/null
  docker exec -u root app-claude rm -rf /app/prisma/seed-data
  docker cp prisma/seed-data app-claude:/app/prisma/seed-data >/dev/null
fi
# admin 初始密码走官方 helper（scripts/lib/test-creds.mjs 的 adminPass()，读 .env.test.local），
# 不在脚本里出现密钥字面 + 复用单一凭证源（pre-commit 密钥扫描友好）。
ADMIN_PW=$(node -e "import('./scripts/lib/test-creds.mjs').then(m=>process.stdout.write(m.adminPass())).catch(e=>{console.error(e.message);process.exit(1)})")
[ ${#ADMIN_PW} -ge 8 ] || { echo "❌ 取 admin 初始密码失败（见 scripts/lib/test-creds.mjs / .env.test.local）"; exit 1; }
docker exec -e ADMIN_INITIAL_PASSWORD="$ADMIN_PW" app-claude node /app/prisma/seed-prod.cjs >/dev/null
echo "    ✅ seed-prod 骨架完成（HQ/角色/admin/课程级别/catalog/优惠政策/配置）"

echo "═══ [5/7] 还原 dev 字典 ═══"
if [ "$DICT_N" -gt 0 ]; then
  docker exec -i -e PGPASSWORD="$POSTGRES_PASSWORD" postgres-claude \
    psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -v ON_ERROR_STOP=1 -q < "$DICTS_BK"
  echo "    ✅ 字典还原 $DICT_N 条"
else
  echo "    ⚠️ 无字典 dump（dev 之前字典空）→ 须先在 dev UI 导字典，否则 03_students minSchoolHits 门禁回滚"
fi

echo "═══ [6/7] 清 dev idmap → _stale（防 loadGlobalMap 命中陈旧 newId）═══"
D=scripts/migrate-legacy/_idmap
STALE="$D/_stale_${TS}_dev_rehearsal"
mkdir -p "$STALE"
find "$D" -maxdepth 1 -type f -name '*.dev.json'    -exec mv {} "$STALE"/ \; 2>/dev/null || true
find "$D" -maxdepth 1 -type f -name '*.dev.d*.json' -exec mv {} "$STALE"/ \; 2>/dev/null || true
echo "    ✅ dev idmap 已清（剩 $(find "$D" -maxdepth 1 -type f -name '*.dev*.json' | wc -l | tr -d ' ')）"

echo "═══ [7/8] dev 全链重迁（含全部后置阶段：sweep / 08g / 05x / Layer2 双账户池）═══"
npx tsx scripts/migrate-legacy/migrate-all.ts --apply

echo "═══ [8/8] 旧 CDN 章/签名 re-host 到七牛（容器内 node，用 dev 七牛凭据；课程图/头像不动）═══"
# 容器内执行（七牛凭据在容器 env；DIRECT_URL superuser 绕 RLS 扫全量）。失败不阻塞——URL 仍指旧 CDN 可用，可重跑补残量。
docker exec app-claude node /app/scripts/rehost-legacy-files.cjs \
  || echo "⚠️ re-host 非致命失败，可重跑：docker exec app-claude node /app/scripts/rehost-legacy-files.cjs"

echo ""
echo "✅ dev 彩排重迁完成。建议校验（全绿后才 prod 从头重迁）："
echo "   npx tsx scripts/verify-dual-account-migration.ts   # 双账户 12/0 + accountType↔seasonTag 一致"
echo "   npx tsx scripts/verify-dual-account-gate.ts        # gate 闸门指标=0"
