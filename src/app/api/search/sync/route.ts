import { NextRequest } from "next/server";
import { initSearchIndexes, syncAll } from "@/services/search.service";
import { success, error } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";

/** POST /api/search/sync — 全量同步搜索索引（仅需登录） */
async function handlePost(_request: NextRequest, _ctx: AuthContext) {
  try {
    await initSearchIndexes();
    const result = await syncAll();
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "同步失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const POST = withAuth(handlePost);
