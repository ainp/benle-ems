import { NextRequest } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { success, error } from "@/lib/api-response";
import { parseRange, type RangeCompareMode } from "@/lib/date-range";
import { getCampusMatrixWithCompare } from "@/services/report-exec-compare.service";

const VALID_COMPARE: ReadonlyArray<RangeCompareMode> = ["none", "yoy", "mom", "wow"];

async function handleGet(request: NextRequest, _ctx: AuthContext) {
  try {
    const sp = request.nextUrl.searchParams;
    const range = parseRange({ from: sp.get("from"), to: sp.get("to") });
    if (!range) return error("BAD_REQUEST", "from / to 缺失或非法", 400);
    const compareRaw = sp.get("compare") ?? "none";
    const compareMode: RangeCompareMode = (VALID_COMPARE as readonly string[]).includes(compareRaw)
      ? (compareRaw as RangeCompareMode)
      : "none";
    const data = await getCampusMatrixWithCompare(range, compareMode);
    return success(data);
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "查询校区对比失败", 500);
  }
}

export const GET = withAuth(handleGet, { permission: "reports.exec:read" });
