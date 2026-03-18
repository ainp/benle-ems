import { NextRequest } from "next/server";
import { queryDictionaries } from "@/services/settings.service";
import { paginated, error } from "@/lib/api-response";
import { withAuth, type AuthContext } from "@/lib/with-auth";

/** GET /api/dictionaries — 字典列表（仅需登录） */
async function handleGet(request: NextRequest, _ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const type = sp.get("type") || undefined;
    const page = parseInt(sp.get("page") || "1", 10);
    const pageSize = parseInt(sp.get("pageSize") || "20", 10);
    const result = await queryDictionaries({ type, page, pageSize });
    return paginated(result.data, result.total, result.page, result.pageSize);
  } catch (e) {
    const message = e instanceof Error ? e.message : "查询失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet);
