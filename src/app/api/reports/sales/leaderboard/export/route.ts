import { NextRequest, NextResponse } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { error } from "@/lib/api-response";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";
import { parseRange } from "@/lib/date-range";
import { getSalesLeaderboard, type SalesLeaderboardRow } from "@/services/report-sales.service";
import { streamWorkbookToResponse, cents, ymd } from "@/lib/export-xlsx";

async function handleGet(request: NextRequest, ctx: AuthContext): Promise<NextResponse> {
  try {
    const sp = request.nextUrl.searchParams;
    const range = parseRange({ from: sp.get("from"), to: sp.get("to") });
    if (!range) return error("BAD_REQUEST", "from / to 参数缺失或非法", 400);
    let campusId: string | undefined;
    try {
      campusId = resolveCampusFilter(ctx, sp.get("campusId"));
    } catch (e) {
      if (e instanceof CampusForbiddenError) return error("FORBIDDEN", e.message, 403);
      throw e;
    }
    const rows = await getSalesLeaderboard(range, campusId);
    return streamWorkbookToResponse<SalesLeaderboardRow>(
      rows,
      [
        { key: "sellerName", header: "销售", width: 14 },
        { key: "newCount", header: "招新单数", width: 10 },
        { key: "newAmount", header: "招新金额（元）", width: 16, fmt: (r) => cents(r.newAmount) },
        { key: "renewCount", header: "续费单数", width: 10 },
        { key: "renewAmount", header: "续费金额（元）", width: 16, fmt: (r) => cents(r.renewAmount) },
        { key: "totalCount", header: "总单数", width: 10 },
        { key: "totalAmount", header: "总金额（元）", width: 16, fmt: (r) => cents(r.totalAmount) },
        { key: "arpu", header: "客单价（元）", width: 14, fmt: (r) => cents(r.arpu) },
      ],
      {
        sheetName: "销售业绩榜",
        filename: `销售业绩榜-${ymd(range.from)}-${ymd(range.to)}`,
        meta: [
          { label: "报表名称", value: "销售业绩榜（招新 vs 续费拆分）" },
          { label: "统计周期", value: `${ymd(range.from)} ~ ${ymd(range.to)}` },
          { label: "校区范围", value: campusId ?? "全部可见校区" },
        ],
      },
    );
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "导出业绩榜失败", 500);
  }
}

export const GET = withAuth(handleGet, { permission: "reports.export:write" });
