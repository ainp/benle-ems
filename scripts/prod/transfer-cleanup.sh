#!/bin/bash
# 转岗记录定期清理：归档 6 个月前的 UserTransfer 到 JSON，然后 DELETE。
# 部署位置：VPS /opt/ems/scripts/transfer-cleanup.sh
# crontab：0 3 1 * * /opt/ems/scripts/transfer-cleanup.sh
#
# 软删用户保留不动（successor 链路标签依赖 user_id 仍存在）。
set -euo pipefail

LOG=/opt/ems/logs/transfer-cleanup.log
BACKUP_DIR=/opt/ems/backups
PG_USER=ems_prod
PG_DB=ems
CONTAINER=postgres-claude
RETENTION_INTERVAL="6 months"

mkdir -p "$BACKUP_DIR" "$(dirname "$LOG")"

# 重定向所有输出到日志（同时保留 stderr 在 cron 邮件里能看到错误）
exec >> "$LOG"

echo ""
echo "=== $(date '+%Y-%m-%d %H:%M:%S') transfer-cleanup 开始 ==="

# 1. 统计待清理数量
COUNT=$(docker exec "$CONTAINER" psql -U "$PG_USER" "$PG_DB" -tA -c \
  "SELECT COUNT(*) FROM user_transfers WHERE \"createdAt\" < NOW() - INTERVAL '${RETENTION_INTERVAL}';" | tr -d ' ')

echo "待清理 (createdAt < NOW() - ${RETENTION_INTERVAL}): ${COUNT} 条"

if [ "$COUNT" = "0" ]; then
  echo "→ 本月无可清理记录，结束"
  exit 0
fi

# 2. 导出 JSON 归档（含完整字段 + from/operator 用户快照）
YEAR_MONTH=$(date +%Y%m)
ARCHIVE_FILE="${BACKUP_DIR}/transfer_archive_${YEAR_MONTH}.json"

docker exec "$CONTAINER" psql -U "$PG_USER" "$PG_DB" -tA -c "
  SELECT COALESCE(JSONB_AGG(row_to_json(t)::jsonb), '[]'::jsonb) FROM (
    SELECT ut.*,
      (SELECT JSONB_BUILD_OBJECT('id', u1.id, 'username', u1.username, 'nickname', u1.nickname)
        FROM users u1 WHERE u1.id = ut.\"fromUserId\") AS \"fromUserSnapshot\",
      (SELECT JSONB_BUILD_OBJECT('id', u2.id, 'username', u2.username, 'nickname', u2.nickname)
        FROM users u2 WHERE u2.id = ut.\"operatorId\") AS \"operatorSnapshot\"
    FROM user_transfers ut
    WHERE ut.\"createdAt\" < NOW() - INTERVAL '${RETENTION_INTERVAL}'
  ) t;
" > "$ARCHIVE_FILE"

# 3. 校验归档文件
if [ ! -s "$ARCHIVE_FILE" ]; then
  echo "❌ 归档失败：文件为空，终止删除"
  exit 1
fi

# 简单 JSON 合法性校验
if ! python3 -c "import json,sys; json.load(open('${ARCHIVE_FILE}'))" 2>/dev/null; then
  echo "❌ 归档失败：JSON 不合法，终止删除"
  exit 1
fi

ARCHIVE_SIZE=$(du -h "$ARCHIVE_FILE" | cut -f1)
echo "→ 归档完成: ${ARCHIVE_FILE} (${ARCHIVE_SIZE})"

# 4. 执行 DELETE
DELETED=$(docker exec "$CONTAINER" psql -U "$PG_USER" "$PG_DB" -tA -c \
  "DELETE FROM user_transfers WHERE \"createdAt\" < NOW() - INTERVAL '${RETENTION_INTERVAL}' RETURNING 1;" | wc -l | tr -d ' ')

echo "✅ DB 清理完成: ${DELETED} 条已删除"
echo "=== $(date '+%Y-%m-%d %H:%M:%S') transfer-cleanup 完成 ==="
