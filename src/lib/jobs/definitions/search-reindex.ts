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
import { runWithRlsBypass } from "@/lib/prisma-rls-context";

export async function rebuildAllSearchIndexes() {
  const startedAt = Date.now();
  // Why: worker 无请求上下文 → 不包 bypass 时 prisma(ems_app) 落入 deny-by-default，
  //   syncAll 各 RLS 表取 0 行 → addDocuments([]) 空操作 → 索引冻结在最后一次有上下文的快照
  //   （2026-06-05 诊断：prod 索引停在 06-03 快照，新建/迁移数据全缺）。
  //   runWithRlsBypass 设 bypass=true，跨所有 Organization 全量重建。
  const stats = await runWithRlsBypass(async () => {
    await initSearchIndexes();
    return syncAll();
  });
  const elapsedMs = Date.now() - startedAt;
  console.log(`[job:search-reindex] done in ${elapsedMs}ms`, stats);
}
