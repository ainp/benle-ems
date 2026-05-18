import { NextRequest, NextResponse } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { error } from "@/lib/api-response";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";
import { parseRange } from "@/lib/date-range";
import { getRevenueDaily } from "@/services/report-finance.service";
import { streamWorkbookToResponse, cents, ymd } from "@/lib/export-xlsx";

interface FlatRow {
  scope: string;          // "汇总" or 校区名
  reconciledRevenue: number;
  reconciledCount: number;
  inFlightAmount: number;
  inFlightCount: number;
  deferredRevenue: number; // 仅汇总行有
  earnedRevenue: number;   // 仅汇总行有
  goodsRevenue: number;    // 仅汇总行有
}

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

    const { kpi, byCampus } = await getRevenueDaily({ campusId, range });

    const rows: FlatRow[] = [
      {
        scope: "全部",
        reconciledRevenue: kpi.reconciledRevenue,
        reconciledCount: kpi.reconciledCount,
        inFlightAmount: kpi.inFlightAmount,
        inFlightCount: kpi.inFlightCount,
        deferredRevenue: kpi.deferredRevenue,
        earnedRevenue: kpi.earnedRevenue,
        goodsRevenue: kpi.goodsRevenue,
      },
      ...byCampus.map((c) => ({
        scope: c.campusName,
        reconciledRevenue: c.reconciledRevenue,
        reconciledCount: c.reconciledCount,
        inFlightAmount: c.inFlightAmount,
        inFlightCount: c.inFlightCount,
        deferredRevenue: 0,
        earnedRevenue: 0,
        goodsRevenue: 0,
      })),
    ];

    return streamWorkbookToResponse<FlatRow>(
      rows,
      [
        { key: "scope", header: "范围", width: 24 },
        { key: "reconciledRevenue", header: "已对账营收（元）", width: 18, fmt: (r) => cents(r.reconciledRevenue) },
        { key: "reconciledCount", header: "已对账单数", width: 12 },
        { key: "inFlightAmount", header: "在途资金（元）", width: 16, fmt: (r) => cents(r.inFlightAmount) },
        { key: "inFlightCount", header: "在途单数", width: 10 },
        { key: "deferredRevenue", header: "预收余额（元）", width: 16, fmt: (r) => (r.deferredRevenue ? cents(r.deferredRevenue) : "") },
        { key: "earnedRevenue", header: "真实收入（元）", width: 16, fmt: (r) => (r.earnedRevenue ? cents(r.earnedRevenue) : "") },
        { key: "goodsRevenue", header: "教材收入（元）", width: 16, fmt: (r) => (r.goodsRevenue ? cents(r.goodsRevenue) : "") },
      ],
      {
        sheetName: "营收日报",
        filename: `营收日报-${ymd(range.from)}-${ymd(range.to)}`,
        meta: [
          { label: "报表名称", value: "营收日报" },
          { label: "统计周期", value: `${ymd(range.from)} ~ ${ymd(range.to)}` },
          { label: "校区范围", value: campusId ?? "全部可见校区" },
          { label: "生成时间", value: new Date().toISOString() },
        ],
      },
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : "导出营收日报失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "reports.export:write" });
