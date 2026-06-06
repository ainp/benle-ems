import { NextRequest } from "next/server";
import { initSearchIndexes, syncAll } from "@/services/search.service";
import { runWithRlsBypass } from "@/lib/prisma-rls-context";
import { isSuperAdmin } from "@/lib/permissions";
import { success, error, forbidden } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";

/**
 * POST /api/search/sync — 全量同步搜索索引。
 *
 * ⚠️ 必须 super_admin：syncAll 跨所有 Organization 重建索引。
 *   受限用户（单 org 上下文）若触发，RLS 会让 syncAll 只看到自己 org 的行 →
 *   addDocuments 把索引污染成单 org 快照（2026-06-05 诊断同源根因）。
 *   故收紧为 super_admin + 显式 runWithRlsBypass（与 /api/admin/search/init 同口径）。
 */
async function handlePost(_request: NextRequest, ctx: AuthContext) {
  if (!isSuperAdmin(ctx.roles)) {
    return forbidden("仅超级管理员可全量同步搜索索引");
  }
  try {
    const result = await runWithRlsBypass(async () => {
      await initSearchIndexes();
      return syncAll();
    });
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "同步失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost);
