import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { isSuperAdmin } from "@/lib/permissions";
import { initSearchIndexes, syncAll } from "@/services/search.service";
import { runWithRlsBypass } from "@/lib/prisma-rls-context";
import { success, forbidden, serverError } from "@/lib/api-response";

/**
 * POST /api/admin/search/init
 *
 * 初始化 Meilisearch 索引 + 全量同步所有数据。
 * 仅 super_admin 可调（破坏性强，会重建索引配置）。
 *
 * 典型场景：
 * - prod 首次部署后必须跑一次（否则索引不存在，前端报"搜索服务异常"）
 * - 索引配置变更后（新增 filterable/searchable 字段）需要重跑
 * - 数据漂移修复（BullMQ daily 任务每日 03:00 也跑同款流程）
 */
async function handlePost(_request: NextRequest, ctx: AuthContext) {
  if (!isSuperAdmin(ctx.roles)) {
    return forbidden("仅超级管理员可初始化搜索索引");
  }

  const startedAt = Date.now();
  try {
    // Why: super_admin 经 withAuth 已注入 bypass 上下文，此处显式再包一层做防御 —
    //   保证即便鉴权侧 bypass 推导变化，全量重建仍跨所有 Organization（避免污染成单 org）。
    const stats = await runWithRlsBypass(async () => {
      await initSearchIndexes();
      return syncAll();
    });
    const elapsedMs = Date.now() - startedAt;
    return success({
      ...stats,
      elapsedMs,
      message: `索引初始化完成，耗时 ${elapsedMs}ms`,
    });
  } catch (e) {
    console.error("[search/init] failed:", e);
    return serverError(e, "搜索索引初始化失败");
  }
}

export const POST = withAuth(handlePost);
