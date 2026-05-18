import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { parseRange } from "@/lib/date-range";
import { getCampusMatrix } from "@/services/report-exec.service";

async function handleGet(request: NextRequest, _ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const range = parseRange({ from: sp.get("from"), to: sp.get("to") });
    if (!range) return error("BAD_REQUEST", "from / to 缺失或非法", 400);
    const data = await getCampusMatrix(range);
    return success(data);
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "查询校区对比失败", 500);
  }
}

export const GET = withAuth(handleGet, { permission: "reports.exec:read" });
