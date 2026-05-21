import { NextRequest, NextResponse } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { error } from "@/lib/api-response";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";
import { getCampusBalanceSheet, type BalanceSheetRow } from "@/services/report-exec-balance-sheet.service";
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
    const rows = await getCampusBalanceSheet(campusId, { orgIds: ctx.orgIds, orgScopeAll: ctx.orgScopeAll });
    return streamWorkbookToResponse<BalanceSheetRow>(
      rows,
      [
        { key: "campusName", header: "校区", width: 20 },
        { key: "activeStudentCount", header: "在读学生", width: 12 },
        { key: "deferredRevenue", header: "预收余额(元)", width: 16, fmt: (r) => cents(r.deferredRevenue) },
        { key: "earnedRevenue", header: "累计真实收入(元)", width: 18, fmt: (r) => cents(r.earnedRevenue) },
        { key: "refundedAmount", header: "累计退费(元)", width: 16, fmt: (r) => cents(r.refundedAmount) },
        { key: "arpu", header: "ARPU(元)", width: 14, fmt: (r) => cents(r.arpu) },
      ],
      {
        sheetName: "学员资产负债",
        filename: `学员资产负债表-${ymd(new Date())}`,
        meta: [
          { label: "报表名称", value: "学员资产负债表（累计至今）" },
          { label: "生成时间", value: new Date().toISOString() },
          { label: "校区范围", value: campusId ?? "全部可见校区" },
          { label: "口径说明", value: "预收=ClassHour.tuitionRemains；真实收入=ATTENDANCE 累计；退费=Refund.status=10" },
        ],
      },
    );
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "导出失败", 500);
  }
}

export const GET = withAuth(handleGet, { permission: "reports.export:write" });
