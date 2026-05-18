import { NextRequest, NextResponse } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { error } from "@/lib/api-response";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";
import { parseRange } from "@/lib/date-range";
import { getRefundAnalysis, type RefundByTypeRow } from "@/services/report-finance.service";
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
    const { byType } = await getRefundAnalysis({ campusId, range });
    return streamWorkbookToResponse<RefundByTypeRow>(
      byType,
      [
        { key: "label", header: "退款类型", width: 18 },
        { key: "appliedCount", header: "申请笔数", width: 12 },
        { key: "appliedAmount", header: "申请金额（元）", width: 16, fmt: (r) => cents(r.appliedAmount) },
        { key: "approvedCount", header: "通过笔数", width: 12 },
        { key: "approvedAmount", header: "通过金额（元）", width: 16, fmt: (r) => cents(r.approvedAmount) },
        { key: "executedCount", header: "执行笔数", width: 12 },
        { key: "executedAmount", header: "执行金额（元）", width: 16, fmt: (r) => cents(r.executedAmount) },
      ],
      {
        sheetName: "退款分析",
        filename: `退款分析-${ymd(range.from)}-${ymd(range.to)}`,
        meta: [
          { label: "报表名称", value: "退款分析（按 refundType 7 类聚类）" },
          { label: "统计周期", value: `${ymd(range.from)} ~ ${ymd(range.to)}` },
          { label: "校区范围", value: campusId ?? "全部可见校区" },
        ],
      },
    );
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "导出退款分析失败", 500);
  }
}

export const GET = withAuth(handleGet, { permission: "reports.export:write" });
