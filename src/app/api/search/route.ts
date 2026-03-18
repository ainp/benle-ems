import { NextRequest } from "next/server";
import { globalSearch } from "@/services/search.service";
import { success, error } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";

/** GET /api/search?q=关键词&campusId=xxx — 全局搜索（仅需登录） */
async function handleGet(request: NextRequest, _ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const q = sp.get("q") || "";
    const campusId = sp.get("campusId") || undefined;

    if (!q.trim()) return success({ students: [], leads: [], orders: [], totalHits: 0 });

    const result = await globalSearch(q, campusId);
    return success(result);
  } catch (e) {
    const message = e instanceof Error ? e.message : "搜索失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet);
