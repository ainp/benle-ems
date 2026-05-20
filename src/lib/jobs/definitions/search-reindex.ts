/**
 * 搜索索引每日全量重建任务
 *
 * 用于兜底 fire-and-forget 增量同步的失败漂移（meilisearch 临时不可用、网络抖动、
 * service hook 漏接等），保证最坏情况下索引数据在 24h 内自愈。
 *
 * 任务行为：
 * 1. 调 initSearchIndexes()（幂等，重复设置 searchable/filterable 字段）
 * 2. 调 syncAll() 全量重建 students/leads/orders 索引文档
 *
 * 调度：每日 03:00 Asia/Shanghai（避开业务高峰 + outbox 5s + release 1min 任务）
 */

import { initSearchIndexes, syncAll } from "@/services/search.service";

export async function rebuildAllSearchIndexes() {
  const startedAt = Date.now();
  await initSearchIndexes();
  const stats = await syncAll();
  const elapsedMs = Date.now() - startedAt;
  console.log(`[job:search-reindex] done in ${elapsedMs}ms`, stats);
}
