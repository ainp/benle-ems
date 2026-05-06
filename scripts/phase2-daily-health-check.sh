#!/usr/bin/env bash
# Phase 2 灰度期日常健康检查 — 5 个指标 1 分钟跑完
# 用法：bash scripts/phase2-daily-health-check.sh
# 任一红灯立即排查
set -e

ssh deploy@ems.ben-le.cn 'docker exec -i postgres-claude psql -U ems_prod -d ems' <<'SQL'
\echo ====== 1) 死信队列（应为 0；非 0 则 outbox handler 5 次重试都失败了）======
SELECT topic, COUNT(*) AS dead_count, MAX("createdAt") AS last_seen
FROM outbox_events WHERE status = 'dead_letter' GROUP BY topic;

\echo
\echo ====== 2) 微信通知失败（status=2，最近 24h；0 = 全成功）======
SELECT type, COUNT(*) AS failures, MAX("createdAt") AS last_seen
FROM wechat_notifications
WHERE "createdAt" > NOW() - INTERVAL '24 hours' AND status = 2
GROUP BY type;

\echo
\echo ====== 3) 印象城最近 7 天取消量（看是否异常飙升）======
SELECT DATE("cancelledAt") AS day, COUNT(*) AS cancelled,
       COUNT(DISTINCT "cancelledById") AS operators
FROM orders
WHERE "cancelledAt" > NOW() - INTERVAL '7 days'
  AND "campusId" = 'cmokpw18t00jnqo01rvxr0mck'
GROUP BY DATE("cancelledAt") ORDER BY 1 DESC;

\echo
\echo ====== 4) 撤销窗口异常滞留（>30min 还没释放说明 cron 漏跑，应为 0）======
SELECT 'coupons' AS t, COUNT(*) FROM coupons
  WHERE "pendingReleaseAt" < NOW() - INTERVAL '30 minutes'
UNION ALL SELECT 'deposits', COUNT(*) FROM deposits
  WHERE "pendingReleaseAt" < NOW() - INTERVAL '30 minutes'
UNION ALL SELECT 'promotion_codes', COUNT(*) FROM promotion_codes
  WHERE "pendingReleaseAt" < NOW() - INTERVAL '30 minutes'
UNION ALL SELECT 'payments', COUNT(*) FROM payments
  WHERE "pendingReleaseAt" < NOW() - INTERVAL '30 minutes';

\echo
\echo ====== 5) Outbox 状态分布（pending 应 <50；如堆积说明 worker 卡了）======
SELECT status, COUNT(*) AS cnt FROM outbox_events GROUP BY status;
SQL
