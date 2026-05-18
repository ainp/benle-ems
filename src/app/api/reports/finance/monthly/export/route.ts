import { NextRequest, NextResponse } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { error } from "@/lib/api-response";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";
import { parseRange } from "@/lib/date-range";
import { getMonthlyReconcile, type MonthlyByMethodRow } from "@/services/report-finance.service";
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
    const { byMethod } = await getMonthlyReconcile({ campusId, range });
    return streamWorkbookToResponse<MonthlyByMethodRow>(
      byMethod,
      [
        { key: "payMethod", header: "支付方式", width: 14 },
        { key: "subChannel", header: "子渠道", width: 16 },
        { key: "count", header: "笔数", width: 10 },
        { key: "amount", header: "金额（元）", width: 16, fmt: (r) => cents(r.amount) },
      ],
      {
        sheetName: "月度对账",
        filename: `月度对账-${ymd(range.from)}-${ymd(range.to)}`,
        meta: [
          { label: "报表名称", value: "月度对账（Payment.status=10 已到账）" },
          { label: "统计周期", value: `${ymd(range.from)} ~ ${ymd(range.to)}` },
          { label: "校区范围", value: campusId ?? "全部可见校区" },
        ],
      },
    );
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "导出月度对账失败", 500);
  }
}

export const GET = withAuth(handleGet, { permission: "reports.export:write" });
