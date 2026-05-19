import { NextRequest, NextResponse } from "next/server";
import { withAuth, type AuthContext } from "@/lib/with-auth";
import { error } from "@/lib/api-response";
import { resolveCampusFilter, CampusForbiddenError } from "@/lib/campus-scope";
import { parseRange, presetToRange } from "@/lib/date-range";
import { buildMonthlyPdf } from "@/services/report-monthly-pdf.service";

/** GET /api/reports/exec/monthly-pdf?from=&to=&campusId= — 默认上月 */
async function handleGet(request: NextRequest, ctx: AuthContext): Promise<NextResponse> {
  try {
    const sp = request.nextUrl.searchParams;
    const range = parseRange({ from: sp.get("from"), to: sp.get("to") }) ?? presetToRange("lastMonth")!;
    let campusId: string | undefined;
    try {
      campusId = resolveCampusFilter(ctx, sp.get("campusId"));
    } catch (e) {
      if (e instanceof CampusForbiddenError) return error("FORBIDDEN", e.message, 403);
      throw e;
    }
    const pdf = await buildMonthlyPdf({ range, campusId });
    const filename = `EMS-月报-${range.from.toISOString().slice(0, 7)}.pdf`;
    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(filename)}`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return error("INTERNAL_ERROR", e instanceof Error ? e.message : "生成月报 PDF 失败", 500);
  }
}

export const GET = withAuth(handleGet, { permission: "reports.exec:read" });
