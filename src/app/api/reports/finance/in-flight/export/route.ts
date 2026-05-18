import { NextRequest, NextResponse } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { error } from "@/lib/api-response";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";
import { getInFlight, type InFlightDetailRow } from "@/services/report-finance.service";
import { streamWorkbookToResponse, cents, ymd } from "@/lib/export-xlsx";

async function handleGet(request: NextRequest, ctx: AuthContext): Promise<NextResponse> {
  try {
    let campusId: string | undefined;
    try {
      campusId = resolveCampusFilter(ctx, request.nextUrl.searchParams.get("campusId"));
    } catch (e) {
      if (e instanceof CampusForbiddenError) return error("FORBIDDEN", e.message, 403);
      throw e;
    }

    const { details } = await getInFlight(campusId);
    return streamWorkbookToResponse<InFlightDetailRow>(
      details,
      [
        { key: "orderNo", header: "订单号", width: 22 },
        { key: "studentName", header: "学生", width: 14 },
        { key: "campusName", header: "校区", width: 18 },
        { key: "payPrice", header: "金额（元）", width: 14, fmt: (r) => cents(r.payPrice) },
        { key: "payMethod", header: "支付方式", width: 12 },
        { key: "subChannel", header: "子渠道", width: 12 },
        { key: "payTime", header: "支付时间", width: 18, fmt: (r) => r.payTime?.toISOString().slice(0, 19).replace("T", " ") ?? "" },
        { key: "agingDays", header: "滞留天数", width: 10 },
      ],
      {
        sheetName: "在途资金",
        filename: `在途资金看板-${ymd(new Date())}`,
        meta: [
          { label: "报表名称", value: "在途资金看板（Order.status=5）" },
          { label: "校区范围", value: campusId ?? "全部可见校区" },
          { label: "生成时间", value: new Date().toISOString() },
          { label: "提示", value: "滞留天数 > 3 天为告警阈值" },
        ],
      },
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : "导出在途资金失败";
    return error("INTERNAL_ERROR", message, 500);
  }
}

export const GET = withAuth(handleGet, { permission: "reports.export:write" });
