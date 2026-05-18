import { NextRequest } from "next/server";
import { unstable_cache } from "next/cache";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { parseRange, parseCompareMode, type RangeCompareMode } from "@/lib/date-range";
import { getCampusMatrixWithCompare } from "@/services/report-exec-compare.service";

const getCampusMatrixCached = unstable_cache(
  async (fromIso: string, toIso: string, compareMode: RangeCompareMode) => {
    return getCampusMatrixWithCompare({ from: new Date(fromIso), to: new Date(toIso) }, compareMode);
  },
  ["report-campus-matrix-v1"],
  { revalidate: 60 },
);

async function handleGet(request: NextRequest, _ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const range = parseRange({ from: sp.get("from"), to: sp.get("to") });
    if (!range) return error("BAD_REQUEST", "from / to 缺失或非法", 400);
    const compareMode = parseCompareMode(sp.get("compare"));
    const data = await getCampusMatrixCached(range.from.toISOString(), range.to.toISOString(), compareMode);
    return success(data);
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "查询校区对比失败", 500);
  }
}

export const GET = withAuth(handleGet, { permission: "reports.exec:read" });
